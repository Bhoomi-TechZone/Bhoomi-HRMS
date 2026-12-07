import React, { useState, useRef, useEffect } from 'react';
import { pdfjs, Document, Page } from 'react-pdf';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import mammoth from 'mammoth';
import axios from '../api/axios';
import { getProfessionalErrorMessage } from '../utils/errorMessage';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';

pdfjs.GlobalWorkerOptions.workerSrc = `//unpkg.com/pdfjs-dist@${pdfjs.version}/build/pdf.worker.min.mjs`;

// Load Google Fonts
const loadGoogleFonts = () => {
  const link = document.createElement('link');
  link.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Roboto:wght@400;500;700&family=Montserrat:wght@400;600;700&family=Open+Sans:wght@400;600;700&family=Lato:wght@400;700&family=Poppins:wght@400;600;700&family=Playfair+Display:wght@400;700&family=Merriweather:wght@400;700&display=swap';
  link.rel = 'stylesheet';
  if (!document.querySelector(`link[href="${link.href}"]`)) {
    document.head.appendChild(link);
  }
};
loadGoogleFonts();

const PAGE_WIDTH = 1050;
const PAGE_HEIGHT = 591;

// Parse Mammoth HTML into granular semantic elements (Headings, Paragraphs, Lists, Tables, Images)
function parseDocxIntoSemanticElements(html) {
  if (!html) return [];
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const rawNodes = Array.from(doc.body.childNodes);
  const elements = [];

  const addElement = (elem) => {
    if (!elem.html || !elem.html.trim()) return;
    elements.push(elem);
  };

  for (let i = 0; i < rawNodes.length; i++) {
    const node = rawNodes[i];
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent.trim();
      if (text) {
        addElement({
          type: 'paragraph',
          html: `<p>${node.textContent}</p>`,
          fontSize: 14
        });
      }
      continue;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) continue;

    const tagName = node.tagName.toLowerCase();
    const textContent = node.textContent.trim();
    const imgs = Array.from(node.querySelectorAll('img'));
    const isDirectImg = tagName === 'img';

    // Standalone image or image container
    if (isDirectImg || (imgs.length > 0 && !textContent)) {
      const targetImgs = isDirectImg ? [node] : imgs;
      for (const imgEl of targetImgs) {
        const imgSrc = imgEl.getAttribute('src');
        if (imgSrc) {
          addElement({
            type: 'image',
            src: imgSrc,
            html: `<img src="${imgSrc}" style="max-width: 100%; border-radius: 6px; display: block;" />`,
            fontSize: 14
          });
        }
      }
      continue;
    }

    // Table parsing: keep whole table initially, paginateDocxElements will split by measured row heights only if needed
    if (tagName === 'table') {
      const rows = Array.from(node.querySelectorAll('tr'));
      if (!rows.length) continue;
      addElement({
        type: 'table',
        html: node.outerHTML,
        rowHtmls: rows.map(tr => tr.outerHTML),
        fontSize: 13
      });
      continue;
    }

    // List parsing: use direct child <li> items so nested sub-lists are not duplicated
    if (tagName === 'ul' || tagName === 'ol') {
      const directItems = Array.from(node.children).filter(c => c.tagName && c.tagName.toLowerCase() === 'li');
      const items = directItems.length > 0 ? directItems : Array.from(node.querySelectorAll('li'));
      if (!items.length) continue;
      const startNum = parseInt(node.getAttribute('start') || '1', 10) || 1;
      addElement({
        type: 'list',
        listTag: tagName,
        startNum,
        itemHtmls: items.map(li => li.outerHTML),
        html: node.outerHTML,
        fontSize: 14
      });
      continue;
    }

    // Native headings (h1 - h6)
    if (/^h[1-6]$/i.test(tagName)) {
      if (!textContent) continue;
      const level = parseInt(tagName.charAt(1), 10) || 1;
      addElement({
        type: 'heading',
        level,
        html: node.outerHTML,
        fontSize: 14
      });
      continue;
    }

    // Check for standalone bold paragraphs acting as headings (entire line bold, short, not a sentence with "Note:" prefix)
    const boldNodes = Array.from(node.querySelectorAll('strong, b'));
    const boldTextLen = boldNodes.reduce((sum, b) => sum + b.textContent.trim().length, 0);
    const isMostlyBold = textContent.length > 0 && boldTextLen >= textContent.length * 0.85;
    const isNumberedTitle = /^\d+(?:\.\d+)*[.)]?\s+[A-Za-z]/.test(textContent) && textContent.length < 85 && !/[.!?]$/.test(textContent);
    const isBoldHeadingPara = tagName === 'p' && textContent.length < 90 && (isMostlyBold || isNumberedTitle);

    if (isBoldHeadingPara) {
      addElement({
        type: 'heading',
        level: 2,
        html: `<h2>${node.innerHTML}</h2>`,
        fontSize: 14
      });
      continue;
    }

    // Regular paragraph or blockquote / div
    if (!textContent && imgs.length === 0) continue;

    addElement({
      type: 'paragraph',
      textContent,
      html: tagName === 'p' ? node.outerHTML : `<p>${node.innerHTML}</p>`,
      fontSize: 14
    });
  }

  return elements;
}

// Measure image natural dimensions with safe timeout
function loadImageDimensions(src) {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve({ width: 500, height: 260 }), 3000);
    img.onload = () => {
      clearTimeout(timer);
      resolve({
        width: img.naturalWidth || 500,
        height: img.naturalHeight || 260
      });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve({ width: 500, height: 260 });
    };
    img.src = src;
  });
}

// Measure exact rendered heights in DOM and paginate elements cleanly onto 1050x591 slides
async function paginateDocxElements(elements, { startX, contentWidth, startY, maxPageY, gapY }) {
  const maxContentHeight = maxPageY - startY;

  // Create offscreen measurement container matching .text-box-wrapper .ql-editor styling
  const measureHost = document.createElement('div');
  measureHost.className = 'text-box-wrapper';
  measureHost.style.cssText = `
    position: fixed;
    left: -99999px;
    top: 0;
    width: ${contentWidth}px;
    visibility: hidden;
    pointer-events: none;
    box-sizing: border-box;
    font-family: 'Inter', sans-serif;
    border: 2px solid transparent;
    padding: 0;
    margin: 0;
    height: auto;
  `;
  const measureEditor = document.createElement('div');
  measureEditor.className = 'ql-editor';
  measureHost.appendChild(measureEditor);
  document.body.appendChild(measureHost);

  const measureHtmlHeight = (html, fontSize = 14) => {
    measureHost.style.fontSize = `${fontSize}px`;
    measureEditor.innerHTML = html;
    return Math.max(22, Math.ceil(measureHost.getBoundingClientRect().height));
  };

  try {
    // Expand any oversized elements (long paragraphs, tall tables, long lists) into page-fitting chunks
    const prepared = [];

    for (const elem of elements) {
      if (elem.type === 'image' && elem.src) {
        const dims = await loadImageDimensions(elem.src);
        const maxImgW = Math.min(contentWidth, 720);
        const maxImgH = Math.min(320, maxContentHeight);
        const scale = Math.min(maxImgW / dims.width, maxImgH / dims.height, 1);
        const fitW = Math.max(80, Math.round(dims.width * scale));
        const fitH = Math.max(60, Math.round(dims.height * scale));
        prepared.push({
          ...elem,
          measuredHeight: fitH,
          customWidth: fitW,
          customHeight: fitH,
          customX: startX + Math.max(0, Math.round((contentWidth - fitW) / 2))
        });
        continue;
      }

      if (elem.type === 'table' && Array.isArray(elem.rowHtmls) && elem.rowHtmls.length > 1) {
        const fullH = measureHtmlHeight(elem.html, elem.fontSize);
        if (fullH <= maxContentHeight) {
          prepared.push({ ...elem, measuredHeight: fullH });
        } else {
          const headerRow = elem.rowHtmls[0];
          let chunk = [headerRow];
          for (let r = 1; r < elem.rowHtmls.length; r++) {
            const candidateRows = [...chunk, elem.rowHtmls[r]];
            const candidateHtml = `<table>${candidateRows.join('')}</table>`;
            const candidateH = measureHtmlHeight(candidateHtml, elem.fontSize);
            if (candidateH > maxContentHeight && chunk.length > 1) {
              const chunkHtml = `<table>${chunk.join('')}</table>`;
              prepared.push({
                type: 'table',
                html: chunkHtml,
                fontSize: elem.fontSize,
                measuredHeight: measureHtmlHeight(chunkHtml, elem.fontSize)
              });
              chunk = [headerRow, elem.rowHtmls[r]];
            } else {
              chunk.push(elem.rowHtmls[r]);
            }
          }
          if (chunk.length > 0) {
            const chunkHtml = `<table>${chunk.join('')}</table>`;
            prepared.push({
              type: 'table',
              html: chunkHtml,
              fontSize: elem.fontSize,
              measuredHeight: measureHtmlHeight(chunkHtml, elem.fontSize)
            });
          }
        }
        continue;
      }

      if (elem.type === 'list' && Array.isArray(elem.itemHtmls) && elem.itemHtmls.length > 1) {
        const fullH = measureHtmlHeight(elem.html, elem.fontSize);
        if (fullH <= maxContentHeight) {
          prepared.push({ ...elem, measuredHeight: fullH });
        } else {
          let chunk = [];
          let chunkStart = elem.startNum || 1;
          for (let j = 0; j < elem.itemHtmls.length; j++) {
            const candidate = [...chunk, elem.itemHtmls[j]];
            const startAttr = elem.listTag === 'ol' && chunkStart > 1 ? ` start="${chunkStart}"` : '';
            const candidateHtml = `<${elem.listTag}${startAttr}>${candidate.join('')}</${elem.listTag}>`;
            const candidateH = measureHtmlHeight(candidateHtml, elem.fontSize);
            if (candidateH > maxContentHeight && chunk.length > 0) {
              const finalStartAttr = elem.listTag === 'ol' && chunkStart > 1 ? ` start="${chunkStart}"` : '';
              const chunkHtml = `<${elem.listTag}${finalStartAttr}>${chunk.join('')}</${elem.listTag}>`;
              prepared.push({
                type: 'list',
                listTag: elem.listTag,
                startNum: chunkStart,
                itemHtmls: chunk,
                html: chunkHtml,
                fontSize: elem.fontSize,
                measuredHeight: measureHtmlHeight(chunkHtml, elem.fontSize)
              });
              chunkStart = (elem.startNum || 1) + j;
              chunk = [elem.itemHtmls[j]];
            } else {
              chunk.push(elem.itemHtmls[j]);
            }
          }
          if (chunk.length > 0) {
            const finalStartAttr = elem.listTag === 'ol' && chunkStart > 1 ? ` start="${chunkStart}"` : '';
            const chunkHtml = `<${elem.listTag}${finalStartAttr}>${chunk.join('')}</${elem.listTag}>`;
            prepared.push({
              type: 'list',
              listTag: elem.listTag,
              startNum: chunkStart,
              itemHtmls: chunk,
              html: chunkHtml,
              fontSize: elem.fontSize,
              measuredHeight: measureHtmlHeight(chunkHtml, elem.fontSize)
            });
          }
        }
        continue;
      }

      const h = measureHtmlHeight(elem.html, elem.fontSize);
      if (elem.type === 'paragraph' && h > maxContentHeight && elem.textContent) {
        const sentences = elem.textContent.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [elem.textContent];
        let curText = '';
        for (const sent of sentences) {
          const nextText = curText ? `${curText} ${sent.trim()}` : sent.trim();
          const nextH = measureHtmlHeight(`<p>${nextText}</p>`, elem.fontSize);
          if (nextH > maxContentHeight && curText) {
            const pHtml = `<p>${curText}</p>`;
            prepared.push({
              type: 'paragraph',
              html: pHtml,
              fontSize: elem.fontSize,
              measuredHeight: measureHtmlHeight(pHtml, elem.fontSize)
            });
            curText = sent.trim();
          } else {
            curText = nextText;
          }
        }
        if (curText) {
          const pHtml = `<p>${curText}</p>`;
          prepared.push({
            type: 'paragraph',
            html: pHtml,
            fontSize: elem.fontSize,
            measuredHeight: measureHtmlHeight(pHtml, elem.fontSize)
          });
        }
      } else {
        prepared.push({ ...elem, measuredHeight: h });
      }
    }

    // Place prepared blocks onto pages; split lists/tables across remaining page space when helpful
    const pages = [[]];
    let currentY = startY;

    const startNewPage = () => {
      pages.push([]);
      currentY = startY;
    };

    for (let i = 0; i < prepared.length; i++) {
      const elem = prepared[i];
      const elemHeight = elem.measuredHeight;

      // Orphan heading check: ensure heading stays with at least the start of the following element
      let neededHeight = elemHeight;
      if (elem.type === 'heading' && i + 1 < prepared.length) {
        const nextElem = prepared[i + 1];
        neededHeight = elemHeight + gapY + Math.min(80, nextElem.measuredHeight);
      }

      if (currentY > startY && currentY + neededHeight > maxPageY) {
        // If a list doesn't fit completely in remaining space, split its items across the page break cleanly
        if (elem.type === 'list' && Array.isArray(elem.itemHtmls) && elem.itemHtmls.length > 2) {
          const remainingSpace = maxPageY - currentY;
          let fitCount = 0;
          for (let k = 1; k < elem.itemHtmls.length; k++) {
            const startAttr = elem.listTag === 'ol' && (elem.startNum || 1) > 1 ? ` start="${elem.startNum}"` : '';
            const subHtml = `<${elem.listTag}${startAttr}>${elem.itemHtmls.slice(0, k).join('')}</${elem.listTag}>`;
            if (measureHtmlHeight(subHtml, elem.fontSize) <= remainingSpace) {
              fitCount = k;
            } else {
              break;
            }
          }
          if (fitCount >= 2 && fitCount < elem.itemHtmls.length) {
            const startAttr1 = elem.listTag === 'ol' && (elem.startNum || 1) > 1 ? ` start="${elem.startNum}"` : '';
            const html1 = `<${elem.listTag}${startAttr1}>${elem.itemHtmls.slice(0, fitCount).join('')}</${elem.listTag}>`;
            const h1 = measureHtmlHeight(html1, elem.fontSize);
            pages[pages.length - 1].push({
              ...elem,
              html: html1,
              x: startX,
              y: currentY,
              width: contentWidth,
              height: 'auto'
            });

            const nextStart = (elem.startNum || 1) + fitCount;
            const startAttr2 = elem.listTag === 'ol' ? ` start="${nextStart}"` : '';
            const restItems = elem.itemHtmls.slice(fitCount);
            const html2 = `<${elem.listTag}${startAttr2}>${restItems.join('')}</${elem.listTag}>`;
            const h2 = measureHtmlHeight(html2, elem.fontSize);
            startNewPage();
            pages[pages.length - 1].push({
              ...elem,
              html: html2,
              x: startX,
              y: currentY,
              width: contentWidth,
              height: 'auto'
            });
            currentY += h2 + gapY;
            continue;
          }
        }

        startNewPage();
      }

      pages[pages.length - 1].push({
        ...elem,
        x: elem.customX !== undefined ? elem.customX : startX,
        y: currentY,
        width: elem.customWidth !== undefined ? elem.customWidth : contentWidth,
        height: elem.customHeight !== undefined ? elem.customHeight : 'auto'
      });

      currentY += elemHeight + gapY;
    }

    return pages;
  } finally {
    if (measureHost.parentNode) {
      measureHost.parentNode.removeChild(measureHost);
    }
  }
}

const customStyle = `
  @keyframes spin {
    0% { transform: rotate(0deg); }
    100% { transform: rotate(360deg); }
  }
  .ql-container {
    height: 100% !important;
    min-height: 40px;
    font-size: inherit;
    border: none !important;
    box-sizing: border-box !important;
  }
  .text-box-wrapper .ql-container.ql-snow {
    border: none !important;
  }
  .ql-editor {
    overflow-y: visible !important;
    overflow-x: visible !important;
    overflow: visible !important;
    height: auto !important;
    padding: 0px !important;
    min-height: 0 !important;
    box-sizing: border-box !important;
    line-height: 1.5 !important;
    white-space: normal !important;
  }
  
  /* Make sure quill inherits the wrapper font family */
  .text-box-wrapper .ql-editor {
    font-family: inherit !important;
    height: auto !important;
    overflow: visible !important;
    white-space: normal !important;
    word-break: break-word !important;
    overflow-wrap: break-word !important;
    color: #0f172a !important;
  }

  .text-box-wrapper .ql-editor p {
    margin: 0 0 6px 0 !important;
    line-height: 1.5 !important;
  }

  .text-box-wrapper .ql-editor p:last-child,
  .text-box-wrapper .ql-editor ul:last-child,
  .text-box-wrapper .ql-editor ol:last-child {
    margin-bottom: 0 !important;
  }

  .text-box-wrapper .ql-editor ul, 
  .text-box-wrapper .ql-editor ol {
    margin: 4px 0 6px 0 !important;
    padding-left: 24px !important;
    display: block !important;
  }

  .text-box-wrapper .ql-editor ul {
    list-style-type: disc !important;
  }

  .text-box-wrapper .ql-editor ol {
    list-style-type: decimal !important;
  }

  .text-box-wrapper .ql-editor li {
    margin-bottom: 3px !important;
    line-height: 1.45 !important;
    display: list-item !important;
    list-style: inherit !important;
    color: inherit !important;
    padding-left: 0 !important;
  }

  /* Prevent quill.snow.css from drawing a second pseudo-element bullet/number on top of native list markers */
  .text-box-wrapper .ql-editor li::before,
  .text-box-wrapper .ql-editor li::after {
    content: none !important;
    display: none !important;
    width: 0 !important;
    margin: 0 !important;
  }

  .text-box-wrapper .ql-editor h1,
  .text-box-wrapper .ql-editor h2,
  .text-box-wrapper .ql-editor h3,
  .text-box-wrapper .ql-editor h4 {
    margin: 4px 0 4px 0 !important;
    font-weight: 700 !important;
    color: #0f172a !important;
    line-height: 1.3 !important;
  }
  .text-box-wrapper .ql-editor h1 { font-size: 1.45em !important; }
  .text-box-wrapper .ql-editor h2 { font-size: 1.25em !important; }
  .text-box-wrapper .ql-editor h3 { font-size: 1.1em !important; }

  .text-box-wrapper .ql-editor table {
    width: 100% !important;
    border-collapse: collapse !important;
    margin: 4px 0 !important;
    font-size: 0.95em !important;
    display: table !important;
    table-layout: auto !important;
    word-break: break-word !important;
  }
  .text-box-wrapper .ql-editor table tr {
    display: table-row !important;
  }
  .text-box-wrapper .ql-editor table th,
  .text-box-wrapper .ql-editor table td {
    display: table-cell !important;
    border: 1px solid #cbd5e1 !important;
    padding: 6px 10px !important;
    text-align: left !important;
    vertical-align: middle !important;
    color: #1e293b !important;
  }
  .text-box-wrapper .ql-editor table th {
    background: #f1f5f9 !important;
    font-weight: 700 !important;
  }
  
  /* Make sure the active box editor doesn't get pushed down */
  .text-box-wrapper .ql-container {
    margin-top: 0;
  }
  
  /* Make images fill the text box so they can be resized using the box's resize handle */
  .text-box-wrapper img {
    width: 100%;
    height: 100%;
    display: block;
    object-fit: contain;
  }
  
  /* Prevent page scrolling when resizing elements */
  body.is-resizing {
    overflow: hidden !important;
    touch-action: none !important;
    -webkit-overflow-scrolling: none !important;
  }
  
  /* Hide the global Quill toolbar - we use per-textbox toolbars instead */
  .ql-toolbar {
    display: none !important;
  }
`;

// Inject custom styles directly into document head so html2canvas iframe clone always inherits them
const injectCustomStyles = () => {
  if (typeof document === 'undefined') return;
  const styleId = 'proposal-custom-styles';
  let styleEl = document.getElementById(styleId);
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = styleId;
    document.head.appendChild(styleEl);
  }
  styleEl.innerHTML = customStyle;
};
injectCustomStyles();

export function ProposalGenerator({ isOpen, onClose, onSuccess, proposalId, readOnly = false, initialTab = 'form' }) {
  const [numPages, setNumPages] = useState(null);
  const [isLoadingProposal, setIsLoadingProposal] = useState(false);
  const [proposalTitle, setProposalTitle] = useState('Custom Generated Proposal');
  const [savedBase64Pdf, setSavedBase64Pdf] = useState(null);
  const [isDownloading, setIsDownloading] = useState(false);

  // Text boxes state: { id, pageId, type, text, x, y, width, height, fontSize, data? }
  const [textBoxes, setTextBoxes] = useState([]);
  const [activeBoxId, setActiveBoxId] = useState(null);
  const [editingBoxId, setEditingBoxId] = useState(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [selectedPageToAdd, setSelectedPageToAdd] = useState(0);

  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef(false); // synchronous ref to prevent scroll flicker
  const dragStartPos = useRef({ x: 0, y: 0 });
  const quillRef = useRef(null);
  const [rotationTooltip, setRotationTooltip] = useState({ visible: false, angle: 0 });
  const [activeHandle, setActiveHandle] = useState(null); // 'rotate' | 'move' | null

  const [history, setHistory] = useState([{ textBoxes: [], pageSequence: [] }]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const isHistoryUpdate = useRef(false);

  const [pageSequence, setPageSequence] = useState([]);
  const [draggedPageIndex, setDraggedPageIndex] = useState(null);
  const [dragOverIndex, setDragOverIndex] = useState(null);

  useEffect(() => {
    if (isHistoryUpdate.current) {
      isHistoryUpdate.current = false;
      return;
    }
    if (isLoadingProposal || pageSequence.length === 0) return;
    const timer = setTimeout(() => {
      if (isDragging) return;
      const snapshot = { textBoxes, pageSequence };
      setHistory(prev => {
        // Seed initial state cleanly when first loaded
        if (prev.length === 1 && prev[0].pageSequence.length === 0) {
          setHistoryIndex(0);
          return [snapshot];
        }
        const currentHistory = prev.slice(0, historyIndex + 1);
        const lastSnap = currentHistory[currentHistory.length - 1];
        if (lastSnap && JSON.stringify(lastSnap) === JSON.stringify(snapshot)) {
          return prev;
        }
        const newHistory = [...currentHistory, snapshot];
        if (newHistory.length > 50) newHistory.shift();
        setHistoryIndex(newHistory.length - 1);
        return newHistory;
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [textBoxes, pageSequence, isDragging, historyIndex, isLoadingProposal]);

  const handleUndo = () => {
    if (historyIndex > 0) {
      isHistoryUpdate.current = true;
      const newIndex = historyIndex - 1;
      const snap = history[newIndex];
      setHistoryIndex(newIndex);
      setTextBoxes(snap.textBoxes || []);
      if (snap.pageSequence && snap.pageSequence.length > 0) {
        setPageSequence(snap.pageSequence);
        setSelectedPageToAdd(prev => Math.min(prev, snap.pageSequence.length - 1));
      }
      setActiveBoxId(null);
      setEditingBoxId(null);
    }
  };

  const handleRedo = () => {
    if (historyIndex < history.length - 1) {
      isHistoryUpdate.current = true;
      const newIndex = historyIndex + 1;
      const snap = history[newIndex];
      setHistoryIndex(newIndex);
      setTextBoxes(snap.textBoxes || []);
      if (snap.pageSequence && snap.pageSequence.length > 0) {
        setPageSequence(snap.pageSequence);
        setSelectedPageToAdd(prev => Math.min(prev, snap.pageSequence.length - 1));
      }
      setActiveBoxId(null);
      setEditingBoxId(null);
    }
  };

  useEffect(() => {
    let timer = null;
    if (isOpen) {
      // Clear defaults or previous session
      setTextBoxes([]);
      setPageSequence([]);
      setHistory([{ textBoxes: [], pageSequence: [] }]);
      setHistoryIndex(0);
      setSelectedPageToAdd(0);
      setActiveBoxId(null);
      setEditingBoxId(null);
      setSavedBase64Pdf(null);
      setIsDownloading(false);
      setProposalTitle('Custom Generated Proposal');
      setIsLoadingProposal(true);

      if (proposalId) {
        axios.get(`/proposals/${proposalId}?t=${Date.now()}`).then(res => {
          if (res.data) {
            if (res.data.title) setProposalTitle(res.data.title);
            if (res.data.pdfEditorState) {
              const { savedTextBoxes, savedPageSequence, base64Pdf } = res.data.pdfEditorState;
              if (savedTextBoxes) setTextBoxes(savedTextBoxes);
              if (savedPageSequence) setPageSequence(savedPageSequence);
              if (base64Pdf) setSavedBase64Pdf(base64Pdf);
            }
          }
        }).catch(err => {
          console.error("Error fetching proposal state:", err);
          alert(getProfessionalErrorMessage(err, 'Unable to load proposal details right now. Please try again.'));
        }).finally(() => {
          setIsLoadingProposal(false);
        });
      } else {
        // Brief settle delay only when initializing a brand-new blank editor
        timer = setTimeout(() => {
          setIsLoadingProposal(false);
        }, 250);
      }
    } else {
      setIsLoadingProposal(false);
    }

    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isOpen, proposalId]);

  const onDocumentLoadSuccess = ({ numPages }) => {
    setNumPages(numPages);
    setPageSequence(prev => {
      if (prev.length > 0) return prev;
      return Array.from(new Array(numPages), (_, i) => ({
        id: `page-${i + 1}-${Date.now()}`,
        originalPageNumber: i + 1
      }));
    });
  };

  const activeModules = React.useMemo(() => ({
    toolbar: [
      [{ 'header': [1, 2, 3, false] }],
      ['bold', 'italic', 'underline', 'strike'],
      [{ 'color': [] }, { 'background': [] }],
      [{ 'list': 'ordered' }, { 'list': 'bullet' }],
      ['image'],
      ['clean']
    ],
    history: {
      delay: 500,
      maxStack: 100,
      userOnly: true
    }
  }), []);

  const getSpawnY = () => {
    const container = document.getElementById('pdf-scroll-container');
    const pageObj = pageSequence[selectedPageToAdd];
    if (!pageObj) return 100;
    const pageEl = document.getElementById(`pdf-page-container-${pageObj.id}`);
    if (container && pageEl) {
      const pageRect = pageEl.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      if (pageRect.top < containerRect.top) {
        return (containerRect.top - pageRect.top) + 100;
      }
    }
    return 100;
  };

  const addTextBox = (e) => {
    if (e) e.stopPropagation();
    if (!pageSequence[selectedPageToAdd]) return;

    // Get page dimensions to center the text box
    const pageObj = pageSequence[selectedPageToAdd];
    const pageEl = document.getElementById(`pdf-page-container-${pageObj.id}`);
    let centerX = 100; // fallback

    if (pageEl) {
      const pageWidth = pageEl.offsetWidth || PAGE_WIDTH;
      const textBoxWidth = 250;
      centerX = (pageWidth - textBoxWidth) / 2; // Center horizontally
    }

    const newBox = {
      id: Date.now().toString(),
      type: 'text',
      pageId: pageSequence[selectedPageToAdd].id,
      text: '<p>New Text Box</p>',
      x: centerX,
      y: getSpawnY(),
      width: 250,
      height: 'auto',
      fontSize: 16
    };
    setTextBoxes(prev => [...prev, newBox]);
    setActiveBoxId(newBox.id);
  };

  const imageFileInputRef = useRef(null);
  const docxFileInputRef = useRef(null);
  const [isParsingDocx, setIsParsingDocx] = useState(false);

  const addImageBox = (e) => {
    if (e) e.stopPropagation();
    if (imageFileInputRef.current) {
      imageFileInputRef.current.click();
    }
  };

  const handleImportDocxClick = (e) => {
    if (e) e.stopPropagation();
    if (docxFileInputRef.current) {
      docxFileInputRef.current.click();
    }
  };

  const handleDocxFile = async (file) => {
    if (!file) return;
    if (!file.name.match(/\.(docx)$/i)) {
      alert('Please select a valid Word document (.docx file).');
      return;
    }

    setIsParsingDocx(true);
    try {
      const arrayBuffer = await file.arrayBuffer();
      const options = {
        convertImage: mammoth.images.imgElement(function (image) {
          return image.read("base64").then(function (imageBuffer) {
            return {
              src: "data:" + image.contentType + ";base64," + imageBuffer
            };
          });
        })
      };

      const result = await mammoth.convertToHtml({ arrayBuffer }, options);
      const rawHtml = result.value || '';

      if (!rawHtml.trim()) {
        alert('Could not extract readable content from this Word document.');
        setIsParsingDocx(false);
        return;
      }

      // Parse DOCX HTML into granular semantic elements (Headings, Paragraphs, Lists, Tables, Images)
      const elements = parseDocxIntoSemanticElements(rawHtml);

      if (elements.length === 0) {
        alert('Could not extract readable content from this Word document.');
        setIsParsingDocx(false);
        return;
      }

      // Identify the blank content page in the template (Page 3 in BtplSoft_Proposal.pdf)
      const BLANK_PAGE_ORIGINAL_NUM = Math.min(3, numPages || 3);

      // Remove any extra blank pages created by a previous DOCX import so re-importing is clean
      let updatedSequence = pageSequence.filter(p => !p.isDocxPage);
      if (updatedSequence.length === 0) {
        updatedSequence = Array.from(new Array(numPages || 3), (_, i) => ({
          id: `page-${i + 1}-${Date.now()}`,
          originalPageNumber: i + 1
        }));
      }

      // Auto-detect proposal title from DOCX filename or heading
      const cleanDocxName = file.name.replace(/\.[^/.]+$/, '').trim();
      const firstHeading = elements.find(e => e.type === 'heading');
      const headingText = firstHeading ? firstHeading.html.replace(/<[^>]*>/g, '').trim() : '';

      if (cleanDocxName && (!proposalTitle || proposalTitle === 'Custom Generated Proposal')) {
        setProposalTitle(cleanDocxName);
      } else if (headingText && headingText.length <= 80 && (!proposalTitle || proposalTitle === 'Custom Generated Proposal')) {
        setProposalTitle(headingText);
      }

      // Find the first blank template page (Page 3) in the sequence
      let blankPageIndex = updatedSequence.findIndex(p => p.originalPageNumber === BLANK_PAGE_ORIGINAL_NUM);
      if (blankPageIndex === -1) {
        const insertAt = Math.min(updatedSequence.length, Math.max(1, selectedPageToAdd + 1));
        const newBlankPage = {
          id: `page-${BLANK_PAGE_ORIGINAL_NUM}-${Date.now()}`,
          originalPageNumber: BLANK_PAGE_ORIGINAL_NUM
        };
        updatedSequence.splice(insertAt, 0, newBlankPage);
        blankPageIndex = insertAt;
      }

      // Template layout constants for 1050x591 slide (left sidebar occupies ~0..96px)
      const START_X = 125;
      const CONTENT_WIDTH = 870;
      const START_Y = 44;
      const MAX_PAGE_Y = 546;
      const GAP_Y = 10;

      const paginatedPages = await paginateDocxElements(elements, {
        startX: START_X,
        contentWidth: CONTENT_WIDTH,
        startY: START_Y,
        maxPageY: MAX_PAGE_Y,
        gapY: GAP_Y
      });

      const targetPages = [updatedSequence[blankPageIndex]];
      for (let pIdx = 1; pIdx < paginatedPages.length; pIdx++) {
        const insertAt = blankPageIndex + pIdx;
        const newBlankPage = {
          id: `page-${BLANK_PAGE_ORIGINAL_NUM}-${Date.now()}-${pIdx}`,
          originalPageNumber: BLANK_PAGE_ORIGINAL_NUM,
          isDocxPage: true
        };
        updatedSequence.splice(insertAt, 0, newBlankPage);
        targetPages.push(newBlankPage);
      }

      const importTimestamp = Date.now();
      const newDocxBoxes = [];
      let boxCounter = 0;

      paginatedPages.forEach((pageElements, pIdx) => {
        const targetPage = targetPages[pIdx];
        if (!targetPage) return;
        pageElements.forEach((item) => {
          newDocxBoxes.push({
            id: `docx-box-${importTimestamp}-${boxCounter++}`,
            type: 'text',
            pageId: targetPage.id,
            text: item.html,
            x: item.x,
            y: item.y,
            width: item.width,
            height: item.height,
            fontSize: item.fontSize || 14,
            fontFamily: "'Inter', sans-serif"
          });
        });
      });

      // Clean prior docx boxes from all pages and keep only boxes belonging to remaining pages
      const validPageIds = new Set(updatedSequence.map(p => p.id));
      const filteredTextBoxes = textBoxes.filter(
        b => validPageIds.has(b.pageId) && !String(b.id).startsWith('docx-box-')
      );

      setPageSequence(updatedSequence);
      setTextBoxes([...filteredTextBoxes, ...newDocxBoxes]);
      setSelectedPageToAdd(blankPageIndex);
      setActiveBoxId(null);
      setEditingBoxId(null);

      // Brief delay for smooth UI transition
      await new Promise(r => setTimeout(r, 300));
    } catch (err) {
      console.error('Error importing DOCX:', err);
      alert('Unable to import this Word document. Please verify the file is a valid .docx and try again.');
    } finally {
      setIsParsingDocx(false);
      if (docxFileInputRef.current) docxFileInputRef.current.value = '';
    }
  };

  const handleDocxUpload = (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleDocxFile(file);
  };

  const handleImageUpload = (e) => {
    if (!pageSequence[selectedPageToAdd]) return;
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target.result;

      // Get page dimensions to center the image box
      const pageObj = pageSequence[selectedPageToAdd];
      const pageEl = document.getElementById(`pdf-page-container-${pageObj.id}`);
      let centerX = 100; // fallback

      if (pageEl) {
        const pageWidth = pageEl.offsetWidth || PAGE_WIDTH;
        const imageBoxWidth = 400;
        centerX = (pageWidth - imageBoxWidth) / 2; // Center horizontally
      }

      const newBox = {
        id: Date.now().toString(),
        type: 'text',
        pageId: pageSequence[selectedPageToAdd].id,
        text: `<img src="${base64}" />`,
        x: centerX,
        y: getSpawnY(),
        width: 400,
        height: 300,
        fontSize: 16
      };
      setTextBoxes(prev => [...prev, newBox]);
      setActiveBoxId(newBox.id);
      e.target.value = null;
    };
    reader.readAsDataURL(file);
  };

  const addTableBox = (e) => {
    if (e) e.stopPropagation();
    if (!pageSequence[selectedPageToAdd]) return;
    const newBox = {
      id: Date.now().toString(),
      type: 'table',
      pageId: pageSequence[selectedPageToAdd].id,
      data: Array.from({ length: 3 }, () => Array(3).fill('')),
      x: 125, y: getSpawnY(), width: 560, height: 200, fontSize: 16
    };
    setTextBoxes(prev => [...prev, newBox]);
    setActiveBoxId(newBox.id);
  };

  const duplicatePage = (targetIndex = selectedPageToAdd) => {
    const idx = typeof targetIndex === 'number' ? targetIndex : selectedPageToAdd;
    const pageToDuplicate = pageSequence[idx];
    if (!pageToDuplicate) return;

    const newPageId = `page-${pageToDuplicate.originalPageNumber}-${Date.now()}`;
    const newPage = {
      id: newPageId,
      originalPageNumber: pageToDuplicate.originalPageNumber
    };

    // Clone text boxes belonging to this page
    const boxesToClone = textBoxes.filter(b => b.pageId === pageToDuplicate.id);
    const clonedBoxes = boxesToClone.map((b, cIdx) => ({
      ...b,
      id: `${Date.now()}-${cIdx}-${Math.random().toString(36).slice(2, 7)}`,
      pageId: newPageId
    }));

    const newSequence = [...pageSequence];
    newSequence.splice(idx + 1, 0, newPage);
    setPageSequence(newSequence);
    setTextBoxes(prev => [...prev, ...clonedBoxes]);
    setSelectedPageToAdd(idx + 1);
  };

  const deletePage = (targetIndex = selectedPageToAdd) => {
    if (pageSequence.length <= 1) {
      alert("Cannot delete the last remaining page.");
      return;
    }
    const idx = typeof targetIndex === 'number' ? targetIndex : selectedPageToAdd;
    const pageToDelete = pageSequence[idx];
    if (!pageToDelete) return;

    // Clear active/editing selection if it belonged to the deleted page
    const deletedBoxIds = new Set(textBoxes.filter(b => b.pageId === pageToDelete.id).map(b => b.id));
    if (activeBoxId && deletedBoxIds.has(activeBoxId)) setActiveBoxId(null);
    if (editingBoxId && deletedBoxIds.has(editingBoxId)) setEditingBoxId(null);

    // Remove only text boxes belonging to this specific page ID
    setTextBoxes(prev => prev.filter(b => b.pageId !== pageToDelete.id));

    const newSequence = [...pageSequence];
    newSequence.splice(idx, 1);
    setPageSequence(newSequence);
    setSelectedPageToAdd(Math.max(0, Math.min(idx, newSequence.length - 1)));
  };

  const updateTextBox = (id, field, value) => {
    setTextBoxes(prev => prev.map(box => box.id === id ? { ...box, [field]: value } : box));
  };

  // Reassign a dragged box to whichever page it was dropped onto and update coordinates relative to that page
  const reparentBoxToHoveredPage = (boxId) => {
    const boxEl = document.querySelector(`[data-box-id="${boxId}"]`);
    if (!boxEl || !pageSequence.length) return;

    const boxRect = boxEl.getBoundingClientRect();
    const boxCenterX = boxRect.left + boxRect.width / 2;
    const boxCenterY = boxRect.top + boxRect.height / 2;

    let targetIdx = -1;
    let targetEl = null;
    let targetRect = null;
    let minGapDist = Infinity;

    for (let i = 0; i < pageSequence.length; i++) {
      const p = pageSequence[i];
      const pEl = document.getElementById(`pdf-page-container-${p.id}`);
      if (!pEl) continue;
      const pRect = pEl.getBoundingClientRect();

      if (boxCenterY >= pRect.top && boxCenterY <= pRect.bottom) {
        targetIdx = i;
        targetEl = pEl;
        targetRect = pRect;
        break;
      }
      const dist = boxCenterY < pRect.top ? (pRect.top - boxCenterY) : (boxCenterY - pRect.bottom);
      if (dist < minGapDist) {
        minGapDist = dist;
        targetIdx = i;
        targetEl = pEl;
        targetRect = pRect;
      }
    }

    if (targetIdx === -1 || !targetRect || !targetEl) return;
    const targetPage = pageSequence[targetIdx];
    const originLeft = targetRect.left + (targetEl.clientLeft || 0);
    const originTop = targetRect.top + (targetEl.clientTop || 0);

    setTextBoxes(prev => prev.map(b => {
      if (b.id !== boxId) return b;
      const rawX = b.rotation ? (boxCenterX - originLeft - (Number(b.width) || boxRect.width) / 2) : (boxRect.left - originLeft);
      const rawY = b.rotation ? (boxCenterY - originTop - (boxEl.offsetHeight || boxRect.height) / 2) : (boxRect.top - originTop);
      const clampedX = Math.round(Math.max(0, Math.min(rawX, Math.max(0, PAGE_WIDTH - 40))));
      const clampedY = Math.round(Math.max(0, Math.min(rawY, Math.max(0, PAGE_HEIGHT - Math.min(boxEl.offsetHeight || 30, 60)))));
      if (b.pageId === targetPage.id && b.x === clampedX && b.y === clampedY) return b;
      return { ...b, pageId: targetPage.id, x: clampedX, y: clampedY };
    }));
    setSelectedPageToAdd(targetIdx);
  };

  const handlePointerMove = (e) => {
    return;
  };

  const handlePointerUp = (e) => {
    setIsDragging(false);
    if (e && e.target && e.target.releasePointerCapture && e.pointerId !== undefined) {
      try { e.target.releasePointerCapture(e.pointerId); } catch (err) { }
    }
  };

  const renderPageToCanvas = async (pageElement, pageObj, captureHeight) => {
    return await html2canvas(pageElement, {
      scale: 1.5,
      useCORS: true,
      allowTaint: true,
      backgroundColor: '#ffffff',
      logging: false,
      imageTimeout: 0,
      width: PAGE_WIDTH,
      height: captureHeight,
      windowWidth: PAGE_WIDTH,
      windowHeight: captureHeight,
      scrollX: 0,
      scrollY: 0,
      x: 0,
      y: 0,
      onclone: (clonedDoc) => {
        const targetPage = clonedDoc.getElementById(`pdf-page-container-${pageObj.id}`) || clonedDoc.querySelector(`[data-pdf-page-id="${pageObj.id}"]`);
        if (targetPage) {
          // 1. Copy live background canvas bitmap to cloned targetPage canvas
          const liveCanvas = pageElement.querySelector('canvas');
          const clonedCanvas = targetPage.querySelector('canvas');
          if (liveCanvas && clonedCanvas) {
            clonedCanvas.width = liveCanvas.width;
            clonedCanvas.height = liveCanvas.height;
            clonedCanvas.style.width = `${PAGE_WIDTH}px`;
            clonedCanvas.style.height = `${liveCanvas.offsetHeight || 590}px`;
            const ctx = clonedCanvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(liveCanvas, 0, 0);
            }
          }

          // 2. Clear entire cloned iframe body and mount ONLY targetPage at (0, 0)
          clonedDoc.body.innerHTML = '';
          clonedDoc.body.style.margin = '0';
          clonedDoc.body.style.padding = '0';
          clonedDoc.body.style.background = '#ffffff';
          clonedDoc.body.style.width = `${PAGE_WIDTH}px`;
          clonedDoc.body.style.height = `${captureHeight}px`;
          clonedDoc.body.style.overflow = 'hidden';

          targetPage.style.position = 'relative';
          targetPage.style.margin = '0';
          targetPage.style.left = '0';
          targetPage.style.top = '0';
          targetPage.style.width = `${PAGE_WIDTH}px`;
          targetPage.style.height = `${captureHeight}px`;
          targetPage.style.minHeight = `${captureHeight}px`;
          targetPage.style.boxShadow = 'none';
          targetPage.style.border = 'none';
          targetPage.style.background = '#ffffff';
          targetPage.style.color = '#0f172a';

          // 3. Remove editor handles / overlays
          targetPage.querySelectorAll('[title="Drag to reorder page"], .page-side-controls, .editor-toolbar, .canva-control-bar').forEach(el => el.remove());

          // 4. Force all dynamic text boxes to be fully visible with dark legible typography
          targetPage.querySelectorAll('.text-box-wrapper').forEach(b => {
            b.style.setProperty('display', 'block', 'important');
            b.style.setProperty('visibility', 'visible', 'important');
            b.style.setProperty('opacity', '1', 'important');
            b.style.setProperty('border', 'none', 'important');
            b.style.setProperty('outline', 'none', 'important');
            b.style.setProperty('background', 'transparent', 'important');
            b.style.setProperty('color', '#0f172a', 'important');
            b.style.setProperty('z-index', '999', 'important');
            b.querySelectorAll('p, span, div, li, td, th, h1, h2, h3, h4').forEach(child => {
              child.style.setProperty('visibility', 'visible', 'important');
              child.style.setProperty('opacity', '1', 'important');
              if (!child.style.color || child.style.color === 'inherit') {
                child.style.setProperty('color', '#0f172a', 'important');
              }
            });
          });

          // 5. Enforce full width and borders on tables
          targetPage.querySelectorAll('table').forEach(tbl => {
            tbl.style.setProperty('width', '100%', 'important');
            tbl.style.setProperty('display', 'table', 'important');
            tbl.style.setProperty('border-collapse', 'collapse', 'important');
            tbl.style.setProperty('visibility', 'visible', 'important');
            tbl.querySelectorAll('tr').forEach(tr => tr.style.setProperty('display', 'table-row', 'important'));
            tbl.querySelectorAll('th, td').forEach(cell => {
              cell.style.setProperty('display', 'table-cell', 'important');
              cell.style.setProperty('visibility', 'visible', 'important');
              cell.style.setProperty('border', '1px solid #cbd5e1', 'important');
              cell.style.setProperty('color', '#0f172a', 'important');
            });
          });

          // 6. Enforce proper lists display
          targetPage.querySelectorAll('ul, ol').forEach(list => {
            list.style.setProperty('display', 'block', 'important');
            list.style.setProperty('visibility', 'visible', 'important');
            list.style.setProperty('padding-left', '24px', 'important');
          });
          targetPage.querySelectorAll('li').forEach(li => {
            li.style.setProperty('display', 'list-item', 'important');
            li.style.setProperty('visibility', 'visible', 'important');
            li.style.setProperty('color', '#0f172a', 'important');
          });

          // 7. Enforce image visibility
          targetPage.querySelectorAll('img').forEach(img => {
            img.style.setProperty('visibility', 'visible', 'important');
            img.style.setProperty('opacity', '1', 'important');
            img.style.setProperty('max-width', '100%', 'important');
            if (!img.getAttribute('crossorigin')) {
              img.setAttribute('crossorigin', 'anonymous');
            }
          });

          // 8. Enforce .ql-editor display
          targetPage.querySelectorAll('.ql-editor').forEach(ed => {
            ed.style.setProperty('overflow', 'visible', 'important');
            ed.style.setProperty('height', 'auto', 'important');
            ed.style.setProperty('visibility', 'visible', 'important');
            ed.style.setProperty('opacity', '1', 'important');
            ed.style.setProperty('color', '#0f172a', 'important');
          });

          clonedDoc.body.appendChild(targetPage);
        }

        const styleTag = clonedDoc.createElement('style');
        styleTag.innerHTML = `
          * { box-sizing: border-box !important; }
          .text-box-wrapper { position: absolute !important; display: block !important; visibility: visible !important; opacity: 1 !important; z-index: 999 !important; color: #0f172a !important; }
          .text-box-wrapper p, .text-box-wrapper span, .text-box-wrapper div, .text-box-wrapper li { color: #0f172a !important; visibility: visible !important; opacity: 1 !important; }
          .text-box-wrapper h1, .text-box-wrapper h2, .text-box-wrapper h3, .text-box-wrapper h4 { color: #0f172a !important; font-weight: 700 !important; }
          .text-box-wrapper table { border-collapse: collapse !important; width: 100% !important; display: table !important; }
          .text-box-wrapper th, .text-box-wrapper td { border: 1px solid #cbd5e1 !important; color: #0f172a !important; display: table-cell !important; }
          .text-box-wrapper ul { list-style-type: disc !important; padding-left: 24px !important; display: block !important; }
          .text-box-wrapper ol { list-style-type: decimal !important; padding-left: 24px !important; display: block !important; }
          .text-box-wrapper li { display: list-item !important; margin-bottom: 3px !important; color: #0f172a !important; padding-left: 0 !important; }
          .text-box-wrapper li::before, .text-box-wrapper li::after { content: none !important; display: none !important; width: 0 !important; margin: 0 !important; }
        `;
        clonedDoc.head.appendChild(styleTag);
      }
    });
  };

  const generateFinalPDF = async () => {
    if (!pageSequence.length) return;
    setIsGenerating(true);
    const scrollContainer = document.getElementById('pdf-scroll-container');
    const originalScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;

    try {
      const oldActiveBoxId = activeBoxId;
      const oldEditingBoxId = editingBoxId;
      setActiveBoxId(null);
      setEditingBoxId(null);

      await new Promise(r => setTimeout(r, 60));

      const safeTitle = (proposalTitle || 'Proposal')
        .replace(/[/\\?%*:|"<>]/g, '_')
        .replace(/\s+/g, ' ')
        .trim();

      let pdf = null;

      for (let i = 0; i < pageSequence.length; i++) {
        const pageObj = pageSequence[i];
        const pageElement = document.getElementById(`pdf-page-container-${pageObj.id}`);
        if (!pageElement) continue;

        // Bring page into full view to guarantee accurate coordinates and paint
        if (scrollContainer) {
          scrollContainer.scrollTop = pageElement.offsetTop;
        }
        await new Promise(r => setTimeout(r, 60));

        const bgCanvas = pageElement.querySelector('canvas');
        const captureHeight = bgCanvas ? (bgCanvas.offsetHeight || PAGE_HEIGHT) : PAGE_HEIGHT;

        const canvas = await renderPageToCanvas(pageElement, pageObj, captureHeight);

        const imgData = canvas.toDataURL('image/jpeg', 0.85);
        const isLandscape = canvas.width > canvas.height;
        const orientation = isLandscape ? 'l' : 'p';

        // Precise dimensions in points (pt)
        const ptWidth = canvas.width / 1.5;
        const ptHeight = canvas.height / 1.5;

        if (i === 0) {
          pdf = new jsPDF({
            orientation: orientation,
            unit: 'pt',
            format: [ptWidth, ptHeight]
          });
        } else {
          pdf.addPage([ptWidth, ptHeight], orientation);
        }

        const actualPdfWidth = pdf.internal.pageSize.getWidth();
        const actualPdfHeight = pdf.internal.pageSize.getHeight();

        pdf.addImage(imgData, 'JPEG', 0, 0, actualPdfWidth, actualPdfHeight, undefined, 'FAST');
      }

      if (!pdf) throw new Error("Could not render proposal pages.");

      const base64Pdf = pdf.output('datauristring');
      setSavedBase64Pdf(base64Pdf);

      // Trigger direct PDF file download for user
      pdf.save(`${safeTitle}.pdf`);

      const pdfEditorState = {
        savedTextBoxes: textBoxes,
        savedPageSequence: pageSequence,
        base64Pdf: base64Pdf
      };

      if (proposalId) {
        try {
          const res = await axios.put(`/proposals/${proposalId}`, {
            title: proposalTitle || 'Custom Generated Proposal',
            proposalType: 'international',
            pdfEditorState
          });
          if (onSuccess) onSuccess(res.data);
        } catch (e) {
          console.error('Error saving state:', e);
          alert(getProfessionalErrorMessage(e, 'Unable to save the proposal changes right now. Please try again.'));
        }
      } else {
        const proposalData = {
          title: proposalTitle || 'Custom Generated Proposal',
          proposalType: 'international',
          clientName: 'TBD (Add Client Details)',
          total: 0,
          status: 'draft',
          pdfEditorState
        };

        try {
          const res = await axios.post('/proposals', proposalData);
          if (onSuccess) onSuccess(res.data);
        } catch (apiError) {
          console.error('Error creating proposal record:', apiError);
          alert(getProfessionalErrorMessage(apiError, 'Unable to save the proposal record right now. Please try again.'));
        }
      }
      setActiveBoxId(oldActiveBoxId);
      setEditingBoxId(oldEditingBoxId);
    } catch (err) {
      console.error(err);
      alert('Unable to generate the proposal PDF right now. Please try again.');
    } finally {
      if (scrollContainer) {
        scrollContainer.scrollTop = originalScrollTop;
      }
      setIsGenerating(false);
    }
  };

  const handleDirectDownload = async () => {
    if (!pageSequence.length) return;

    const safeTitle = (proposalTitle || 'Proposal')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .replace(/\s+/g, ' ')
      .trim();

    // Fast path in read-only View mode: download the saved server PDF directly without re-running html2canvas
    setIsDownloading(true);
    if (readOnly && proposalId) {
      try {
        const savedRes = await axios.get(`/proposals/${proposalId}/pdf?onlySaved=true`, {
          responseType: 'blob'
        });
        if (savedRes.status === 200 && savedRes.data && savedRes.data.size > 0) {
          const blobUrl = window.URL.createObjectURL(new Blob([savedRes.data], { type: 'application/pdf' }));
          const link = document.createElement('a');
          link.href = blobUrl;
          link.setAttribute('download', `${safeTitle}.pdf`);
          document.body.appendChild(link);
          link.click();
          link.remove();
          window.URL.revokeObjectURL(blobUrl);
          setIsDownloading(false);
          return;
        }
      } catch (fastErr) {
        console.warn('Saved PDF fast-path unavailable, falling back to client render:', fastErr?.message);
      }
    }

    // Render directly from the live DOM canvas so preview matches download 100%
    const scrollContainer = document.getElementById('pdf-scroll-container');
    const originalScrollTop = scrollContainer ? scrollContainer.scrollTop : 0;

    try {
      const oldActiveBoxId = activeBoxId;
      const oldEditingBoxId = editingBoxId;
      if (oldActiveBoxId !== null) setActiveBoxId(null);
      if (oldEditingBoxId !== null) setEditingBoxId(null);

      if (oldActiveBoxId !== null || oldEditingBoxId !== null) {
        await new Promise(r => requestAnimationFrame(r));
      }

      let pdf = null;

      for (let i = 0; i < pageSequence.length; i++) {
        const pageObj = pageSequence[i];
        const pageElement = document.getElementById(`pdf-page-container-${pageObj.id}`);
        if (!pageElement) continue;

        // Bring page into full view to guarantee accurate coordinates and paint
        if (scrollContainer) {
          scrollContainer.scrollTop = pageElement.offsetTop;
          await new Promise(r => requestAnimationFrame(r));
        }

        const bgCanvas = pageElement.querySelector('canvas');
        const captureHeight = bgCanvas ? (bgCanvas.offsetHeight || PAGE_HEIGHT) : PAGE_HEIGHT;

        const canvas = await renderPageToCanvas(pageElement, pageObj, captureHeight);

        const imgData = canvas.toDataURL('image/jpeg', 0.85);
        const isLandscape = canvas.width > canvas.height;
        const orientation = isLandscape ? 'l' : 'p';

        const ptWidth = canvas.width / 1.5;
        const ptHeight = canvas.height / 1.5;

        if (i === 0) {
          pdf = new jsPDF({
            orientation: orientation,
            unit: 'pt',
            format: [ptWidth, ptHeight]
          });
        } else {
          pdf.addPage([ptWidth, ptHeight], orientation);
        }

        const actualPdfWidth = pdf.internal.pageSize.getWidth();
        const actualPdfHeight = pdf.internal.pageSize.getHeight();

        pdf.addImage(imgData, 'JPEG', 0, 0, actualPdfWidth, actualPdfHeight, undefined, 'FAST');
      }

      if (pdf) {
        pdf.save(`${safeTitle}.pdf`);

        // Sync fresh complete PDF state back to database if proposalId exists
        if (proposalId) {
          const base64Pdf = pdf.output('datauristring');
          setSavedBase64Pdf(base64Pdf);
          axios.put(`/proposals/${proposalId}`, {
            title: proposalTitle || 'Custom Generated Proposal',
            proposalType: 'international',
            pdfEditorState: {
              savedTextBoxes: textBoxes,
              savedPageSequence: pageSequence,
              base64Pdf: base64Pdf
            }
          }).catch(err => console.warn('Background sync note:', err));
        }
      }
      setActiveBoxId(oldActiveBoxId);
      setEditingBoxId(oldEditingBoxId);
    } catch (err) {
      console.error(err);
      alert('Unable to download the proposal PDF right now. Please try again.');
    } finally {
      if (scrollContainer) {
        scrollContainer.scrollTop = originalScrollTop;
      }
      setIsDownloading(false);
    }
  };

  const handleScroll = (e) => {
    if (!pageSequence.length) return;
    const container = e?.currentTarget || document.getElementById('pdf-scroll-container');
    const containerRect = container ? container.getBoundingClientRect() : null;
    const viewportCenterY = containerRect
      ? containerRect.top + containerRect.height / 2
      : window.innerHeight / 2;

    let closestPage = 0;
    let minDistance = Infinity;

    for (let i = 0; i < pageSequence.length; i++) {
      const pageObj = pageSequence[i];
      const pageEl = document.getElementById(`pdf-page-container-${pageObj.id}`);
      if (pageEl) {
        const rect = pageEl.getBoundingClientRect();
        const pageCenter = rect.top + rect.height / 2;
        const distance = Math.abs(viewportCenterY - pageCenter);
        if (distance < minDistance) {
          minDistance = distance;
          closestPage = i;
        }
      }
    }

    if (closestPage !== selectedPageToAdd) {
      setSelectedPageToAdd(closestPage);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 9999, display: 'flex', flexDirection: 'column' }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onClick={(e) => {
        // Deselect if clicking outside any box, but don't deselect if clicking the toolbar
        if (!e.target.closest('.text-box-wrapper') && !e.target.closest('.ql-toolbar') && !e.target.closest('.editor-header')) {
          setActiveBoxId(null);
          setEditingBoxId(null);
        }
      }}
    >
      {/* Loading Spinner Overlay for Open, Save/Generate, or Download */}
      {(isLoadingProposal || isGenerating || isDownloading) && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(0, 0, 0, 0.75)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10001,
          backdropFilter: 'blur(4px)'
        }}>
          <div style={{
            width: '60px',
            height: '60px',
            border: '4px solid rgba(255, 255, 255, 0.3)',
            borderTop: '4px solid #ffffff',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite'
          }} />
          <div style={{
            color: '#ffffff',
            fontSize: '16px',
            fontWeight: 600,
            marginTop: '20px',
            fontFamily: "'Inter', -apple-system, sans-serif"
          }}>
            {isGenerating
              ? 'Generating & Saving Proposal...'
              : (isDownloading
                ? 'Downloading PDF...'
                : (readOnly ? 'Loading Proposal...' : 'Loading Template & Assets...'))}
          </div>
        </div>
      )}

      {/* Header Bar */}
      <div className="editor-header" style={{ position: 'relative', zIndex: 10000, background: '#1f2937', padding: '12px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: 'white', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 'bold', color: 'white', letterSpacing: '0.5px' }}>
            {readOnly ? 'View Proposal' : 'Proposal Editor'}
          </h2>
          {!readOnly && (
            <input
              type="text"
              value={proposalTitle}
              onChange={(e) => setProposalTitle(e.target.value)}
              placeholder="Enter Proposal Title..."
              title="Proposal Title (used as PDF download filename)"
              style={{
                background: '#374151',
                border: '1px solid #4b5563',
                color: 'white',
                padding: '5px 12px',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 600,
                width: '260px',
                outline: 'none'
              }}
            />
          )}
        </div>

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          {!readOnly && (
            <>
              <select
                value={Math.min(selectedPageToAdd, Math.max(0, pageSequence.length - 1))}
                onChange={(e) => {
                  const idx = Number(e.target.value);
                  setSelectedPageToAdd(idx);
                  const pageObj = pageSequence[idx];
                  const pageEl = pageObj ? document.getElementById(`pdf-page-container-${pageObj.id}`) : null;
                  if (pageEl) {
                    pageEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }
                }}
                style={{ padding: '6px 10px', borderRadius: '6px', border: 'none', background: 'white', color: 'black', fontSize: '13px', fontWeight: 600 }}
              >
                {pageSequence.map((p, i) => (
                  <option key={p.id} value={i}>Page {i + 1} of {pageSequence.length}</option>
                ))}
              </select>

              <div style={{ display: 'flex', gap: '6px', background: '#374151', padding: '4px', borderRadius: '6px' }}>
                <button
                  onClick={handleImportDocxClick}
                  style={{
                    padding: '6px 12px',
                    background: 'linear-gradient(135deg, #0284c7 0%, #0369a1 100%)',
                    color: 'white',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    fontSize: '12px',
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px'
                  }}
                  title="Import Word document (.docx)"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" /><polyline points="10 9 9 9 8 9" /></svg>
                  Import DOCX
                </button>
                <button onClick={addTextBox} style={{ padding: '6px 12px', background: '#10b981', color: 'white', border: textBoxes.find(b => b.id === activeBoxId)?.type === 'text' ? '2px solid #ffffff' : '2px solid transparent', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, boxShadow: textBoxes.find(b => b.id === activeBoxId)?.type === 'text' ? '0 0 8px rgba(16,185,129,0.8)' : 'none' }}>+ Text</button>
                <button onClick={addImageBox} style={{ padding: '6px 12px', background: '#8b5cf6', color: 'white', border: textBoxes.find(b => b.id === activeBoxId)?.type === 'image' ? '2px solid #ffffff' : '2px solid transparent', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, boxShadow: textBoxes.find(b => b.id === activeBoxId)?.type === 'image' ? '0 0 8px rgba(139,92,246,0.8)' : 'none' }}>+ Image</button>
                <button onClick={addTableBox} style={{ padding: '6px 12px', background: '#f59e0b', color: 'white', border: textBoxes.find(b => b.id === activeBoxId)?.type === 'table' ? '2px solid #ffffff' : '2px solid transparent', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, boxShadow: textBoxes.find(b => b.id === activeBoxId)?.type === 'table' ? '0 0 8px rgba(245,158,11,0.8)' : 'none' }}>+ Table</button>
                <button onClick={() => duplicatePage(selectedPageToAdd)} style={{ padding: '6px 12px', background: '#14b8a6', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 600 }} title="Duplicate Current Page">Copy Page</button>
                <button onClick={() => deletePage(selectedPageToAdd)} style={{ padding: '6px 12px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px', fontWeight: 600 }} title="Delete Current Page">Delete Page</button>
              </div>

              <div style={{ display: 'flex', gap: '6px', background: '#374151', padding: '4px', borderRadius: '6px', marginLeft: '6px' }}>
                <button
                  onClick={() => {
                    if (!activeBoxId) return;
                    const box = textBoxes.find(b => b.id === activeBoxId);
                    if (!box) return;

                    let nextAlign = 'center';
                    if (box.pageAlign === 'center') nextAlign = 'right';
                    else if (box.pageAlign === 'right') nextAlign = 'left';

                    let newX = box.x;
                    if (nextAlign === 'left') newX = 20;
                    else if (nextAlign === 'center') newX = (PAGE_WIDTH - box.width) / 2;
                    else if (nextAlign === 'right') newX = PAGE_WIDTH - box.width - 20;

                    setTextBoxes(prev => prev.map(b => b.id === box.id ? { ...b, pageAlign: nextAlign, x: newX } : b));
                  }}
                  disabled={!activeBoxId}
                  style={{ padding: '6px 12px', background: activeBoxId ? '#f59e0b' : '#4b5563', color: 'white', border: 'none', borderRadius: '4px', cursor: activeBoxId ? 'pointer' : 'not-allowed', display: 'flex', alignItems: 'center', fontSize: '12px', fontWeight: 600 }}
                  title="Align Selected Box on Page"
                >
                  Alignment
                </button>
                <button onClick={handleUndo} style={{ padding: '6px 10px', background: '#6b7280', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}>⟲ Undo</button>
                <button onClick={handleRedo} style={{ padding: '6px 10px', background: '#6b7280', color: 'white', border: 'none', borderRadius: '4px', cursor: 'pointer', fontSize: '12px' }}>⟳ Redo</button>
              </div>

              <button onClick={generateFinalPDF} disabled={isGenerating} style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', opacity: isGenerating ? 0.7 : 1, fontSize: '12.5px', fontWeight: 700, marginLeft: '10px' }}>
                {isGenerating ? 'Saving…' : 'Save & Generate'}
              </button>
            </>
          )}

          {/* Direct Download button always available in preview & edit */}
          <button onClick={handleDirectDownload} disabled={isGenerating} style={{ padding: '8px 16px', background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', opacity: isGenerating ? 0.7 : 1, fontSize: '12.5px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
            Download PDF
          </button>

          <button onClick={onClose} disabled={isGenerating} style={{ padding: '8px 16px', background: '#ef4444', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12.5px', fontWeight: 700 }}>Close</button>
        </div>
      </div>

      {/* Main PDF Viewer Area - Scrolling vertically */}
      <div
        id="pdf-scroll-container"
        onScroll={handleScroll}
        style={{ flex: 1, overflow: draggingRef.current ? 'hidden' : 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', background: '#374151', padding: '20px', paddingLeft: '50px', touchAction: draggingRef.current ? 'none' : 'auto' }}
      >
        <Document
          file={process.env.PUBLIC_URL + '/BtplSoft_Proposal.pdf'}
          onLoadSuccess={onDocumentLoadSuccess}
          loading={<div style={{ padding: '50px', color: 'white' }}>Loading PDF...</div>}
        >
          {pageSequence.map((pageObj, index) => {
            const pageBoxes = textBoxes.filter(b => b.pageId === pageObj.id);
            const hasActiveBoxOnPage = Boolean(activeBoxId && pageBoxes.some(b => b.id === activeBoxId));
            const isSelectedPage = selectedPageToAdd === index && !readOnly;

            return (
              <div
                key={pageObj.id}
                id={`pdf-page-container-${pageObj.id}`}
                data-pdf-page-id={pageObj.id}
                onClick={() => { if (!readOnly) setSelectedPageToAdd(index); }}
                draggable={!readOnly}
                onDragStart={(e) => {
                  if (readOnly) return;
                  setDraggedPageIndex(index);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(e) => {
                  if (readOnly) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setDragOverIndex(index);
                }}
                onDragLeave={() => setDragOverIndex(null)}
                onDrop={(e) => {
                  if (readOnly) return;
                  e.preventDefault();
                  setDragOverIndex(null);
                  if (draggedPageIndex === null) return;
                  const dropIndex = index;
                  if (draggedPageIndex === dropIndex) return;

                  const newSequence = [...pageSequence];
                  const [draggedPage] = newSequence.splice(draggedPageIndex, 1);
                  newSequence.splice(dropIndex, 0, draggedPage);
                  setPageSequence(newSequence);
                  setSelectedPageToAdd(dropIndex);
                  setDraggedPageIndex(null);
                }}
                onDragEnd={() => {
                  setDraggedPageIndex(null);
                  setDragOverIndex(null);
                }}
                style={{
                  position: 'relative',
                  marginBottom: '34px',
                  boxShadow: isSelectedPage ? '0 0 0 2px #3b82f6, 0 12px 28px rgba(0,0,0,0.45)' : '0 10px 25px rgba(0,0,0,0.5)',
                  background: 'white',
                  width: PAGE_WIDTH,
                  maxWidth: '100%',
                  height: PAGE_HEIGHT,
                  minHeight: PAGE_HEIGHT,
                  border: draggedPageIndex === index ? '2px dashed #3b82f6' : '1px solid #d1d5db',
                  opacity: draggedPageIndex === index ? 0.5 : 1,
                  zIndex: hasActiveBoxOnPage ? 30 : 1
                }}
              >
                {/* Visual Drop Indicator */}
                {dragOverIndex === index && draggedPageIndex !== index && (
                  <div style={{
                    position: 'absolute',
                    top: -15,
                    left: 0,
                    right: 0,
                    height: 8,
                    background: '#3b82f6',
                    borderRadius: 4,
                    zIndex: 100,
                    boxShadow: '0 4px 6px rgba(59, 130, 246, 0.5)'
                  }} />
                )}

                {/* Per-page Side Controls: Drag Handle, Copy & Delete */}
                {!readOnly && (
                  <div className="page-side-controls" style={{ position: 'absolute', top: 16, left: -42, display: 'flex', flexDirection: 'column', gap: '8px', zIndex: 50 }}>
                    <div style={{ width: 30, height: 30, background: isSelectedPage ? '#2563eb' : '#4b5563', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', cursor: 'grab', boxShadow: '0 2px 4px rgba(0,0,0,0.25)', fontSize: '13px', fontWeight: 700 }} title={`Page ${index + 1} — Drag to reorder`}>
                      ☰
                    </div>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); duplicatePage(index); }}
                      style={{ width: 30, height: 30, background: '#0d9488', color: 'white', border: 'none', borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 4px rgba(0,0,0,0.25)', fontSize: '13px', fontWeight: 700 }}
                      title={`Duplicate Page ${index + 1}`}
                    >
                      ⧉
                    </button>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); deletePage(index); }}
                      style={{ width: 30, height: 30, background: '#dc2626', color: 'white', border: 'none', borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 4px rgba(0,0,0,0.25)', fontSize: '13px', fontWeight: 700 }}
                      title={`Delete Page ${index + 1}`}
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* PDF Page Background */}
                <Page
                  pageNumber={pageObj.originalPageNumber}
                  renderTextLayer={false}
                  renderAnnotationLayer={false}
                  width={PAGE_WIDTH}
                />

                {/* Isolated Box Layer: clips inactive pages strictly to slide bounds so content never bleeds across pages */}
                <div
                  className="page-boxes-clip"
                  style={{
                    position: 'absolute',
                    inset: 0,
                    overflow: hasActiveBoxOnPage ? 'visible' : 'hidden',
                    pointerEvents: 'none',
                    zIndex: 10
                  }}
                >
                {/* Render Draggable Text Boxes for this page */}
                {pageBoxes.map(box => (
                  <div
                    key={box.id}
                    data-box-id={box.id}
                    className={`text-box-wrapper ${activeBoxId === box.id ? 'active' : 'inactive'}`}
                    style={{
                      position: 'absolute',
                      left: box.x,
                      top: box.y,
                      width: box.width,
                      height: box.type === 'text' ? 'auto' : (box.height || 'auto'),
                      transform: `rotate(${editingBoxId === box.id ? 0 : (box.rotation || 0)}deg)`,
                      transformOrigin: 'center center',
                      boxSizing: 'border-box',
                      fontSize: `${box.fontSize || 16}px`,
                      fontFamily: box.fontFamily || 'Arial, sans-serif',
                      border: (activeBoxId === box.id && !readOnly) ? '2px solid #8b3dff' : '2px solid transparent',
                      background: (activeBoxId === box.id && !readOnly) ? 'rgba(255, 255, 255, 0.9)' : 'transparent',
                      zIndex: activeBoxId === box.id ? 20 : 10,
                      cursor: (activeBoxId === box.id && !readOnly) ? 'move' : 'default',
                      touchAction: 'none',
                      pointerEvents: 'auto',
                    }}
                    onClick={(e) => { if (!readOnly) { e.stopPropagation(); setActiveBoxId(box.id); } }}
                    onPointerDown={(e) => {
                      if (readOnly) return;
                      if (['TEXTAREA', 'INPUT', 'SELECT', 'BUTTON', 'OPTION', 'TR', 'TD'].includes(e.target.tagName)) {
                        setActiveBoxId(box.id);
                        return;
                      }
                      if (editingBoxId === box.id) {
                        // If they are actively typing, let them click the text
                        return;
                      }
                      e.stopPropagation();
                      e.preventDefault();

                      // Don't prevent scrolling during move - we want auto-scroll
                      // document.body.classList.add('is-resizing'); // REMOVED

                      if (e.target.setPointerCapture && e.pointerId !== undefined) {
                        try { e.target.setPointerCapture(e.pointerId); } catch (err) { }
                      }
                      setActiveBoxId(box.id);
                      setIsDragging(true);
                      draggingRef.current = true;

                      let lastX = e.clientX;
                      let lastY = e.clientY;
                      let hasMoved = false;
                      let autoScrollAnimationId = null;

                      // Auto-scroll function using requestAnimationFrame
                      const performAutoScroll = () => {
                        const mouseY = lastY;
                        const viewportHeight = window.innerHeight;
                        const scrollThreshold = 200; // Increased for easier triggering
                        const toolbarHeight = 0; // No toolbar blocking now

                        let shouldScroll = false;

                        // Calculate distance-based speed (faster when closer to edge)
                        const calculateSpeed = (distance, threshold) => {
                          // Speed ranges from 8 (far) to 25 (close to edge)
                          const normalizedDistance = Math.max(0, Math.min(1, distance / threshold));
                          return Math.round(8 + (1 - normalizedDistance) * 17);
                        };

                        // Scroll down when near bottom
                        if (mouseY > viewportHeight - scrollThreshold) {
                          const distanceFromBottom = viewportHeight - mouseY;
                          const scrollSpeed = calculateSpeed(distanceFromBottom, scrollThreshold);
                          window.scrollBy(0, scrollSpeed);
                          shouldScroll = true;
                        }
                        // Scroll up when near top (account for toolbar)
                        else if (mouseY < scrollThreshold + toolbarHeight) {
                          const currentScroll = document.documentElement.scrollTop || document.body.scrollTop || window.pageYOffset || 0;
                          if (currentScroll > 0) {
                            const distanceFromTop = mouseY - toolbarHeight;
                            const scrollSpeed = calculateSpeed(distanceFromTop, scrollThreshold);
                            window.scrollBy(0, -scrollSpeed);
                            // Force scroll using direct manipulation as fallback
                            document.documentElement.scrollTop = Math.max(0, currentScroll - scrollSpeed);
                            shouldScroll = true;
                          }
                        }

                        // Continue animation if we're still in scroll zone
                        if (shouldScroll && draggingRef.current) {
                          autoScrollAnimationId = requestAnimationFrame(performAutoScroll);
                        } else {
                          autoScrollAnimationId = null;
                        }
                      };

                      const onMove = (moveEvent) => {
                        moveEvent.preventDefault();
                        moveEvent.stopPropagation();

                        const dx = moveEvent.clientX - lastX;
                        const dy = moveEvent.clientY - lastY;
                        if (dx !== 0 || dy !== 0) hasMoved = true;
                        setTextBoxes(prev => prev.map(b => b.id === box.id ? { ...b, x: b.x + dx, y: b.y + dy } : b));
                        lastX = moveEvent.clientX;
                        lastY = moveEvent.clientY;

                        // Start or restart auto-scroll
                        const mouseY = moveEvent.clientY;
                        const viewportHeight = window.innerHeight;
                        const scrollThreshold = 200;
                        const toolbarHeight = 0; // No toolbar blocking now

                        // Check if we're in a scroll zone (account for toolbar at top)
                        const inScrollZone = (mouseY < scrollThreshold + toolbarHeight) || (mouseY > viewportHeight - scrollThreshold);

                        if (inScrollZone && !autoScrollAnimationId) {
                          // Start auto-scroll animation
                          autoScrollAnimationId = requestAnimationFrame(performAutoScroll);
                        } else if (!inScrollZone && autoScrollAnimationId) {
                          // Stop auto-scroll when leaving scroll zone
                          cancelAnimationFrame(autoScrollAnimationId);
                          autoScrollAnimationId = null;
                        }
                      };

                      const onUp = (upEvent) => {
                        // Clear auto-scroll animation
                        if (autoScrollAnimationId) {
                          cancelAnimationFrame(autoScrollAnimationId);
                          autoScrollAnimationId = null;
                        }

                        // Remove the class to re-enable scrolling
                        // document.body.classList.remove('is-resizing'); // REMOVED

                        if (e.target.releasePointerCapture && upEvent.pointerId !== undefined) {
                          try { e.target.releasePointerCapture(upEvent.pointerId); } catch (err) { }
                        }
                        setIsDragging(false);
                        draggingRef.current = false;
                        document.removeEventListener('pointermove', onMove);
                        document.removeEventListener('pointerup', onUp);
                        if (hasMoved) reparentBoxToHoveredPage(box.id);
                      };

                      document.addEventListener('pointermove', onMove, { passive: false });
                      document.addEventListener('pointerup', onUp);
                    }}
                    onDoubleClick={(e) => {
                      if (box.type === 'text') {
                        e.stopPropagation();
                        setEditingBoxId(box.id);
                      }
                    }}
                  >
                    {activeBoxId === box.id && !isGenerating && !readOnly && (
                      <>
                        {/* Canva-Style Controls under the box */}
                        <div style={{ position: 'absolute', bottom: '-40px', left: '50%', transform: 'translateX(-50%)', display: 'flex', gap: '8px', zIndex: 101 }}>
                          {/* Rotate Handle */}
                          <div style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
                            <div
                              style={{
                                width: '28px', height: '28px',
                                background: activeHandle === 'rotate' ? '#3b82f6' : '#ffffff',
                                border: activeHandle === 'rotate' ? '2px solid #1d4ed8' : '1px solid #d1d5db',
                                borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                boxShadow: activeHandle === 'rotate' ? '0 0 10px rgba(59,130,246,0.7)' : '0 2px 4px rgba(0,0,0,0.1)',
                                cursor: 'grab', touchAction: 'none',
                                transition: 'all 0.15s ease',
                                // Visual snap indicator
                                transform: rotationTooltip.isSnapped ? 'scale(1.2)' : 'scale(1)',
                                background: rotationTooltip.isSnapped ? '#10b981' : (activeHandle === 'rotate' ? '#3b82f6' : '#ffffff'),
                                border: rotationTooltip.isSnapped ? '2px solid #059669' : (activeHandle === 'rotate' ? '2px solid #1d4ed8' : '1px solid #d1d5db'),
                                boxShadow: rotationTooltip.isSnapped ? '0 0 20px rgba(16,185,129,0.8)' : (activeHandle === 'rotate' ? '0 0 10px rgba(59,130,246,0.7)' : '0 2px 4px rgba(0,0,0,0.1)')
                              }}
                              title="Rotate (Snap to 0° when close)"
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                e.preventDefault();

                                // Add class to body to prevent scrolling during rotation
                                document.body.classList.add('is-resizing');

                                if (e.target.setPointerCapture && e.pointerId !== undefined) {
                                  try { e.target.setPointerCapture(e.pointerId); } catch (err) { }
                                }
                                setIsDragging(true);
                                draggingRef.current = true;
                                setActiveHandle('rotate');

                                // Lock the element's center in PAGE coordinates at drag-start
                                const wrapperEl = e.target.closest('.text-box-wrapper');
                                const wrapperRect = wrapperEl.getBoundingClientRect();
                                const centerXClient = wrapperRect.left + wrapperRect.width / 2;
                                const centerYClient = wrapperRect.top + wrapperRect.height / 2;

                                // Store the locked center relative to the page container
                                const pageContainer = wrapperEl.parentElement;
                                const pageRect = pageContainer.getBoundingClientRect();
                                const lockedCenterPageX = centerXClient - pageRect.left;
                                const lockedCenterPageY = centerYClient - pageRect.top;

                                const startAngle = Math.atan2(e.clientY - centerYClient, e.clientX - centerXClient) * (180 / Math.PI);
                                const startRotation = box.rotation || 0;

                                setRotationTooltip({ visible: true, angle: Math.round(startRotation) });

                                const onMove = (moveEvent) => {
                                  moveEvent.preventDefault();
                                  moveEvent.stopPropagation();
                                  const currentAngle = Math.atan2(moveEvent.clientY - centerYClient, moveEvent.clientX - centerXClient) * (180 / Math.PI);
                                  let delta = currentAngle - startAngle;
                                  let newRotation = (startRotation + delta) % 360;

                                  // Normalize rotation to -180 to 180 range
                                  if (newRotation > 180) newRotation -= 360;
                                  if (newRotation < -180) newRotation += 360;

                                  // Snap to straight (0°) when within 5 degrees
                                  const snapThreshold = 5;
                                  let isSnapped = false;

                                  if (Math.abs(newRotation) <= snapThreshold) {
                                    newRotation = 0;
                                    isSnapped = true;

                                    // Haptic feedback on mobile devices
                                    if (navigator.vibrate) {
                                      navigator.vibrate(50); // 50ms vibration
                                    }
                                  }

                                  if (moveEvent.shiftKey) {
                                    newRotation = Math.round(newRotation / 45) * 45;
                                  }

                                  setRotationTooltip({
                                    visible: true,
                                    angle: Math.round(newRotation),
                                    isSnapped: isSnapped // Pass snap status to tooltip
                                  });

                                  // Recalculate x/y so the center stays at lockedCenter
                                  setTextBoxes(prev => prev.map(b => {
                                    if (b.id !== box.id) return b;
                                    const newX = lockedCenterPageX - b.width / 2;
                                    const newY = lockedCenterPageY - (b.height || 40) / 2;
                                    return { ...b, rotation: newRotation, x: newX, y: newY };
                                  }));
                                };

                                const onUp = (upEvent) => {
                                  // Remove the class to re-enable scrolling
                                  document.body.classList.remove('is-resizing');

                                  if (e.target.releasePointerCapture && upEvent.pointerId !== undefined) {
                                    try { e.target.releasePointerCapture(upEvent.pointerId); } catch (err) { }
                                  }
                                  setIsDragging(false);
                                  draggingRef.current = false;
                                  setActiveHandle(null);
                                  setRotationTooltip({ visible: false, angle: 0 });
                                  document.removeEventListener('pointermove', onMove);
                                  document.removeEventListener('pointerup', onUp);
                                };

                                document.addEventListener('pointermove', onMove, { passive: false });
                                document.addEventListener('pointerup', onUp);
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={activeHandle === 'rotate' ? '#ffffff' : '#4b5563'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 2v6h-6"></path><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path><path d="M3 2v6h6"></path></svg>
                            </div>
                            {rotationTooltip.visible && activeBoxId === box.id && (
                              <div style={{ position: 'absolute', top: '-34px', background: '#1f2937', color: 'white', padding: '4px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 'bold', pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 2px 4px rgba(0,0,0,0.2)' }}>
                                {rotationTooltip.angle}°
                              </div>
                            )}
                          </div>

                          {/* Move Handle */}
                          <div
                            style={{
                              width: '28px', height: '28px',
                              background: activeHandle === 'move' ? '#10b981' : '#ffffff',
                              border: activeHandle === 'move' ? '2px solid #059669' : '1px solid #d1d5db',
                              borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                              boxShadow: activeHandle === 'move' ? '0 0 10px rgba(16,185,129,0.7)' : '0 2px 4px rgba(0,0,0,0.1)',
                              cursor: 'move', touchAction: 'none',
                              transition: 'all 0.15s ease'
                            }}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              e.preventDefault();
                              if (e.target.setPointerCapture && e.pointerId !== undefined) {
                                try { e.target.setPointerCapture(e.pointerId); } catch (err) { }
                              }
                              setActiveBoxId(box.id);
                              setIsDragging(true);
                              draggingRef.current = true;
                              setActiveHandle('move');

                              let lastX = e.clientX;
                              let lastY = e.clientY;
                              let hasMoved = false;

                              const onMove = (moveEvent) => {
                                moveEvent.preventDefault();
                                const dx = moveEvent.clientX - lastX;
                                const dy = moveEvent.clientY - lastY;
                                if (dx !== 0 || dy !== 0) hasMoved = true;
                                setTextBoxes(prev => prev.map(b => b.id === box.id ? { ...b, x: b.x + dx, y: b.y + dy } : b));
                                lastX = moveEvent.clientX;
                                lastY = moveEvent.clientY;
                              };

                              const onUp = (upEvent) => {
                                if (e.target.releasePointerCapture && upEvent.pointerId !== undefined) {
                                  try { e.target.releasePointerCapture(upEvent.pointerId); } catch (err) { }
                                }
                                setIsDragging(false);
                                draggingRef.current = false;
                                setActiveHandle(null);
                                document.removeEventListener('pointermove', onMove);
                                document.removeEventListener('pointerup', onUp);
                                if (hasMoved) reparentBoxToHoveredPage(box.id);
                              };

                              document.addEventListener('pointermove', onMove, { passive: false });
                              document.addEventListener('pointerup', onUp);
                            }}
                            title="Drag to move"
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={activeHandle === 'move' ? '#ffffff' : '#4b5563'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 9l-3 3 3 3"></path><path d="M9 5l3-3 3 3"></path><path d="M19 9l3 3-3 3"></path><path d="M9 19l3 3 3-3"></path><line x1="2" y1="12" x2="22" y2="12"></line><line x1="12" y1="2" x2="12" y2="22"></line></svg>
                          </div>
                        </div>

                        {/* Render Resize Handles */}
                        {[
                          { dir: 'nw', style: { top: '-7px', left: '-7px', cursor: 'nw-resize' }, type: 'corner' },
                          { dir: 'ne', style: { top: '-7px', right: '-7px', cursor: 'ne-resize' }, type: 'corner' },
                          { dir: 'sw', style: { bottom: '-7px', left: '-7px', cursor: 'sw-resize' }, type: 'corner' },
                          { dir: 'se', style: { bottom: '-7px', right: '-7px', cursor: 'se-resize' }, type: 'corner' },
                          { dir: 'w', style: { top: '50%', left: '-5px', transform: 'translateY(-50%)', cursor: 'ew-resize', height: '20px', width: '8px', borderRadius: '4px' }, type: 'side' },
                          { dir: 'e', style: { top: '50%', right: '-5px', transform: 'translateY(-50%)', cursor: 'ew-resize', height: '20px', width: '8px', borderRadius: '4px' }, type: 'side' },
                        ].map(handle => (
                          <div
                            key={handle.dir}
                            style={{
                              position: 'absolute',
                              width: handle.type === 'corner' ? '14px' : handle.style.width,
                              height: handle.type === 'corner' ? '14px' : handle.style.height,
                              background: '#ffffff',
                              borderRadius: handle.type === 'corner' ? '50%' : handle.style.borderRadius,
                              zIndex: 100,
                              border: '1px solid #9ca3af',
                              boxShadow: '0 1px 2px rgba(0,0,0,0.15)',
                              touchAction: 'none',
                              ...handle.style
                            }}
                            onPointerDown={(e) => {
                              e.preventDefault(); // Prevent page scroll/movement
                              e.stopPropagation();

                              // Add class to body to prevent scrolling during resize
                              document.body.classList.add('is-resizing');

                              // Capture the pointer to ensure smooth dragging
                              if (e.target.setPointerCapture && e.pointerId !== undefined) {
                                try { e.target.setPointerCapture(e.pointerId); } catch (err) { }
                              }

                              setIsDragging(true);
                              draggingRef.current = true;
                              const startX = e.clientX;
                              const startY = e.clientY;
                              const startWidth = box.width;
                              const startHeight = box.height || (box.type === 'image' ? 200 : 30);
                              const startBoxX = box.x;
                              const startBoxY = box.y;

                              const onMove = (moveEvent) => {
                                moveEvent.preventDefault(); // Always prevent default to stop page scrolling
                                moveEvent.stopPropagation();

                                let dx = moveEvent.clientX - startX;
                                let dy = moveEvent.clientY - startY;

                                const rot = box.rotation || 0;
                                if (rot !== 0) {
                                  const rad = -rot * (Math.PI / 180);
                                  const rotatedDx = dx * Math.cos(rad) - dy * Math.sin(rad);
                                  const rotatedDy = dx * Math.sin(rad) + dy * Math.cos(rad);
                                  dx = rotatedDx;
                                  dy = rotatedDy;
                                }

                                let newWidth = startWidth;
                                let newHeight = startHeight;
                                let newX = startBoxX;
                                let newY = startBoxY;
                                let newFontSize = box.fontSize || 16;

                                if (handle.dir.includes('e')) newWidth = Math.max(50, startWidth + dx);
                                if (handle.dir.includes('w')) {
                                  newWidth = Math.max(50, startWidth - dx);
                                  newX = startBoxX + (startWidth - newWidth);
                                }

                                if (handle.type === 'corner') {
                                  const scale = newWidth / startWidth;
                                  newHeight = Math.max(30, startHeight * scale);
                                  if (handle.dir.includes('n')) {
                                    newY = startBoxY + (startHeight - newHeight);
                                  }
                                  if (box.type === 'text' || box.type === 'table') {
                                    newFontSize = Math.max(8, Math.round((box.fontSize || 16) * scale));
                                  }
                                } else {
                                  if (handle.dir.includes('s')) newHeight = Math.max(30, startHeight + dy);
                                  if (handle.dir.includes('n')) {
                                    newHeight = Math.max(30, startHeight - dy);
                                    newY = startBoxY + (startHeight - newHeight);
                                  }
                                }

                                setTextBoxes(prev => prev.map(b => b.id === box.id ? { ...b, width: newWidth, height: newHeight, x: newX, y: newY, fontSize: newFontSize } : b));
                              };
                              const onUp = (upEvent) => {
                                // Remove the class to re-enable scrolling
                                document.body.classList.remove('is-resizing');

                                if (e.target.releasePointerCapture && upEvent.pointerId !== undefined) {
                                  try { e.target.releasePointerCapture(upEvent.pointerId); } catch (err) { }
                                }
                                setIsDragging(false);
                                draggingRef.current = false;
                                document.removeEventListener('pointermove', onMove);
                                document.removeEventListener('pointerup', onUp);
                              };
                              document.addEventListener('pointermove', onMove, { passive: false });
                              document.addEventListener('pointerup', onUp);
                            }}
                          />
                        ))}
                      </>
                    )}
                    {/* Toolbar for the active box */}
                    {!isGenerating && activeBoxId === box.id && !readOnly && (
                      <div style={{ position: 'absolute', bottom: 'calc(100% + 8px)', right: 0, display: 'flex', flexDirection: 'column', gap: '4px', zIndex: 100 }}>
                        {/* Row 1: Text Formatting Toolbar — only visible when editing text */}
                        {editingBoxId === box.id && box.type === 'text' && (
                          <div style={{ display: 'flex', gap: '4px', background: '#ffffff', padding: '6px 10px', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.15)', border: '1px solid #e5e7eb', alignItems: 'center', width: 'max-content', alignSelf: 'flex-end', fontSize: '13px', fontFamily: "'Inter', -apple-system, sans-serif" }}>
                            {[
                              { label: 'B', title: 'Bold', style: { fontWeight: 'bold' }, format: 'bold' },
                              { label: 'I', title: 'Italic', style: { fontStyle: 'italic' }, format: 'italic' },
                              { label: 'U', title: 'Underline', style: { textDecoration: 'underline' }, format: 'underline' },
                              { label: 'S', title: 'Strikethrough', style: { textDecoration: 'line-through' }, format: 'strike' },
                            ].map(btn => (
                              <button
                                key={btn.format}
                                title={btn.title}
                                onMouseDown={(e) => {
                                  e.preventDefault();
                                  const editor = quillRef.current?.getEditor();
                                  if (!editor) return;
                                  const current = editor.getFormat();
                                  editor.format(btn.format, !current[btn.format]);
                                }}
                                style={{ ...btn.style, background: '#f3f4f6', color: '#111827', border: '1px solid #d1d5db', borderRadius: '4px', padding: '3px 8px', cursor: 'pointer', fontSize: '13px', minWidth: '28px' }}
                              >{btn.label}</button>
                            ))}
                            <div style={{ width: '1px', height: '20px', background: '#e5e7eb', margin: '0 4px' }} />
                            {/* Ordered list */}
                            <button title="Ordered List" onMouseDown={(e) => { e.preventDefault(); const ed = quillRef.current?.getEditor(); if (!ed) return; const cur = ed.getFormat(); ed.format('list', cur.list === 'ordered' ? false : 'ordered'); }} style={{ background: '#f3f4f6', color: '#111827', border: '1px solid #d1d5db', borderRadius: '4px', padding: '3px 8px', cursor: 'pointer', fontSize: '13px' }}>1.</button>
                            {/* Bullet list */}
                            <button title="Bullet List" onMouseDown={(e) => { e.preventDefault(); const ed = quillRef.current?.getEditor(); if (!ed) return; const cur = ed.getFormat(); ed.format('list', cur.list === 'bullet' ? false : 'bullet'); }} style={{ background: '#f3f4f6', color: '#111827', border: '1px solid #d1d5db', borderRadius: '4px', padding: '3px 8px', cursor: 'pointer', fontSize: '13px' }}>•</button>
                            <div style={{ width: '1px', height: '20px', background: '#e5e7eb', margin: '0 4px' }} />
                            {/* Text color */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', padding: '3px 6px' }}>
                              <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: 500 }}>A</span>
                              <input type="color" defaultValue="#000000" title="Text Color" onInput={(e) => { const ed = quillRef.current?.getEditor(); if (ed) ed.format('color', e.target.value); }} style={{ width: '18px', height: '18px', border: 'none', background: 'none', cursor: 'pointer', padding: 0 }} />
                            </div>
                            {/* Background color */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px', padding: '3px 6px' }}>
                              <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: 500 }}>BG</span>
                              <input type="color" defaultValue="#ffffff" title="Highlight Color" onInput={(e) => { const ed = quillRef.current?.getEditor(); if (ed) ed.format('background', e.target.value); }} style={{ width: '18px', height: '18px', border: 'none', background: 'none', cursor: 'pointer', padding: 0 }} />
                            </div>
                            <div style={{ width: '1px', height: '20px', background: '#e5e7eb', margin: '0 4px' }} />
                            {/* Clear formatting */}
                            <button title="Clear Formatting" onMouseDown={(e) => { e.preventDefault(); const ed = quillRef.current?.getEditor(); if (ed) { const range = ed.getSelection(); if (range) ed.removeFormat(range.index, range.length); } }} style={{ background: '#f3f4f6', color: '#6b7280', border: '1px solid #d1d5db', borderRadius: '4px', padding: '3px 8px', cursor: 'pointer', fontSize: '11px', fontWeight: 500 }}>Tx</button>
                            {/* Done button */}
                            <button title="Done Editing" onClick={() => setEditingBoxId(null)} style={{ background: '#8b3dff', color: '#ffffff', border: 'none', borderRadius: '4px', padding: '3px 10px', cursor: 'pointer', fontSize: '12px', fontWeight: 600, marginLeft: '4px' }}>Done</button>
                          </div>
                        )}

                        {/* Row 2: Size, Font, Delete */}
                        <div style={{ display: 'flex', gap: '8px', background: '#ffffff', padding: '6px', borderRadius: '8px', boxShadow: '0 4px 12px rgba(0,0,0,0.15)', border: '1px solid #e5e7eb', fontSize: '13px', fontFamily: "'Inter', -apple-system, sans-serif", whiteSpace: 'nowrap', alignItems: 'center' }}>
                          {/* Size */}
                          <div style={{ display: 'flex', alignItems: 'center', background: '#f3f4f6', padding: '2px 8px', borderRadius: '6px' }}>
                            <span style={{ fontSize: '12px', marginRight: '4px', color: '#6b7280', fontWeight: 500 }}>Size</span>
                            <input
                              type="number"
                              value={box.fontSize || 16}
                              onChange={(e) => updateTextBox(box.id, 'fontSize', parseInt(e.target.value) || 16)}
                              style={{ width: '36px', border: 'none', background: 'transparent', outline: 'none', fontSize: '13px', fontWeight: 600, color: '#111827' }}
                            />
                          </div>

                          {/* Font */}
                          <div style={{ display: 'flex', alignItems: 'center', background: '#f3f4f6', padding: '2px 8px', borderRadius: '6px' }}>
                            <span style={{ fontSize: '12px', marginRight: '4px', color: '#6b7280', fontWeight: 500 }}>Font</span>
                            <select
                              value={box.fontFamily || 'Arial, sans-serif'}
                              onChange={(e) => updateTextBox(box.id, 'fontFamily', e.target.value)}
                              style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: '13px', fontWeight: 600, color: '#111827', cursor: 'pointer', maxWidth: '120px' }}
                            >
                              <option value="Arial, sans-serif" style={{ fontFamily: 'Arial, sans-serif' }}>Arial</option>
                              <option value="'Times New Roman', Times, serif" style={{ fontFamily: "'Times New Roman', Times, serif" }}>Times New Roman</option>
                              <option value="Georgia, serif" style={{ fontFamily: "Georgia, serif" }}>Georgia</option>
                              <option value="'Courier New', monospace" style={{ fontFamily: "'Courier New', monospace" }}>Courier New</option>
                              <option value="Verdana, sans-serif" style={{ fontFamily: "Verdana, sans-serif" }}>Verdana</option>
                              <option value="'Inter', sans-serif" style={{ fontFamily: "'Inter', sans-serif" }}>Inter</option>
                              <option value="'Roboto', sans-serif" style={{ fontFamily: "'Roboto', sans-serif" }}>Roboto</option>
                              <option value="'Montserrat', sans-serif" style={{ fontFamily: "'Montserrat', sans-serif" }}>Montserrat</option>
                              <option value="'Open Sans', sans-serif" style={{ fontFamily: "'Open Sans', sans-serif" }}>Open Sans</option>
                              <option value="'Lato', sans-serif" style={{ fontFamily: "'Lato', sans-serif" }}>Lato</option>
                              <option value="'Poppins', sans-serif" style={{ fontFamily: "'Poppins', sans-serif" }}>Poppins</option>
                              <option value="'Playfair Display', serif" style={{ fontFamily: "'Playfair Display', serif" }}>Playfair Display</option>
                              <option value="'Merriweather', serif" style={{ fontFamily: "'Merriweather', serif" }}>Merriweather</option>
                            </select>
                          </div>

                          {/* Table Specific Controls */}
                          {box.type === 'table' && (
                            <div style={{ display: 'flex', gap: '8px', paddingLeft: '8px', borderLeft: '1px solid #e5e7eb' }}>
                              {/* Alignment */}
                              <div style={{ display: 'flex', background: '#f3f4f6', borderRadius: '6px', overflow: 'hidden' }}>
                                <button onClick={(e) => { e.stopPropagation(); updateTextBox(box.id, 'textAlign', 'left'); }} style={{ background: box.textAlign === 'left' ? '#d1d5db' : 'transparent', color: '#374151', border: 'none', padding: '4px 8px', cursor: 'pointer' }} title="Align Left">⫷</button>
                                <button onClick={(e) => { e.stopPropagation(); updateTextBox(box.id, 'textAlign', 'center'); }} style={{ background: (!box.textAlign || box.textAlign === 'center') ? '#d1d5db' : 'transparent', color: '#374151', border: 'none', padding: '4px 8px', cursor: 'pointer' }} title="Align Center">≡</button>
                                <button onClick={(e) => { e.stopPropagation(); updateTextBox(box.id, 'textAlign', 'right'); }} style={{ background: box.textAlign === 'right' ? '#d1d5db' : 'transparent', color: '#374151', border: 'none', padding: '4px 8px', cursor: 'pointer' }} title="Align Right">⫸</button>
                              </div>

                              {/* Rows & Cols */}
                              <div style={{ display: 'flex', gap: '4px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', background: '#ecfdf5', borderRadius: '6px', overflow: 'hidden', border: '1px solid #d1fae5' }}>
                                  <span style={{ fontSize: '12px', padding: '0 6px', color: '#059669', fontWeight: 600 }}>Row</span>
                                  <button onClick={(e) => { e.stopPropagation(); updateTextBox(box.id, 'data', [...box.data, Array(box.data[0].length).fill('')]); }} style={{ background: 'rgba(16, 185, 129, 0.1)', color: '#059669', border: 'none', borderLeft: '1px solid #d1fae5', padding: '4px 8px', cursor: 'pointer', fontWeight: 600 }}>+</button>
                                  <button onClick={(e) => { e.stopPropagation(); if (box.data.length > 1) updateTextBox(box.id, 'data', box.data.slice(0, -1)); }} style={{ background: 'rgba(16, 185, 129, 0.1)', color: '#059669', border: 'none', borderLeft: '1px solid #d1fae5', padding: '4px 8px', cursor: 'pointer', fontWeight: 600 }}>-</button>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', background: '#f5f3ff', borderRadius: '6px', overflow: 'hidden', border: '1px solid #ede9fe' }}>
                                  <span style={{ fontSize: '12px', padding: '0 6px', color: '#7c3aed', fontWeight: 600 }}>Col</span>
                                  <button onClick={(e) => { e.stopPropagation(); updateTextBox(box.id, 'data', box.data.map(row => [...row, ''])); }} style={{ background: 'rgba(124, 58, 237, 0.1)', color: '#7c3aed', border: 'none', borderLeft: '1px solid #ede9fe', padding: '4px 8px', cursor: 'pointer', fontWeight: 600 }}>+</button>
                                  <button onClick={(e) => { e.stopPropagation(); if (box.data[0].length > 1) updateTextBox(box.id, 'data', box.data.map(row => row.slice(0, -1))); }} style={{ background: 'rgba(124, 58, 237, 0.1)', color: '#7c3aed', border: 'none', borderLeft: '1px solid #ede9fe', padding: '4px 8px', cursor: 'pointer', fontWeight: 600 }}>-</button>
                                </div>
                              </div>

                              {/* BG Color */}
                              <div style={{ display: 'flex', alignItems: 'center', background: '#fffbeb', borderRadius: '6px', overflow: 'hidden', border: '1px solid #fef3c7', padding: '2px 4px' }}>
                                <span style={{ fontSize: '12px', padding: '0 4px', color: '#d97706', fontWeight: 600 }}>BG</span>
                                <input type="color" value={box.backgroundColor || '#ffffff'} onChange={(e) => updateTextBox(box.id, 'backgroundColor', e.target.value)} style={{ border: 'none', width: '20px', height: '20px', padding: 0, cursor: 'pointer', background: 'transparent' }} title="Table Background Color" />
                              </div>
                            </div>
                          )}

                          {/* Delete Button */}
                          <div style={{ paddingLeft: '8px', borderLeft: '1px solid #e5e7eb' }}>
                            <button onClick={() => setTextBoxes(prev => prev.filter(b => b.id !== box.id))} style={{ background: '#fef2f2', color: '#ef4444', border: '1px solid #fee2e2', borderRadius: '6px', cursor: 'pointer', padding: '4px 8px', fontWeight: 500 }}>
                              Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* The Content Editor */}
                    <div style={{ opacity: 1, height: 'auto', minHeight: '100%' }}>
                      {box.type === 'table' ? (
                        <table style={{ width: '100%', height: '100%', borderCollapse: 'collapse', background: box.backgroundColor || 'transparent' }}>
                          <tbody>
                            {box.data.map((row, r) => (
                              <tr key={r}>
                                {row.map((cell, c) => (
                                  <td key={c} style={{ border: '1px solid #4b5563', padding: '0' }}>
                                    {activeBoxId === box.id && !isGenerating ? (
                                      <input
                                        type="text"
                                        value={cell}
                                        onChange={(e) => {
                                          const newData = [...box.data];
                                          newData[r][c] = e.target.value;
                                          updateTextBox(box.id, 'data', newData);
                                        }}
                                        style={{ width: '100%', height: '100%', border: 'none', background: 'transparent', padding: '4px 8px', outline: 'none', boxSizing: 'border-box' }}
                                      />
                                    ) : (
                                      <div style={{ width: '100%', height: '100%', padding: '8px', fontSize: 'inherit', boxSizing: 'border-box', textAlign: box.textAlign || 'center', wordBreak: 'break-word', display: 'flex', alignItems: 'center', justifyContent: box.textAlign === 'left' ? 'flex-start' : box.textAlign === 'right' ? 'flex-end' : 'center' }}>
                                        {cell}
                                      </div>
                                    )}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : editingBoxId === box.id ? (
                        <div style={{ position: 'relative' }}>
                          <ReactQuill
                            ref={quillRef}
                            theme="snow"
                            value={box.text}
                            onChange={(content) => updateTextBox(box.id, 'text', content)}
                            modules={{ toolbar: false }}
                            style={{ background: 'white', borderRadius: '4px', minHeight: '80px', border: '1px solid #c4b5fd' }}
                          />
                        </div>
                      ) : (
                        <div
                          className="ql-editor"
                          dangerouslySetInnerHTML={{ __html: box.text || '<p>Double-click to edit</p>' }}
                          style={{ background: 'transparent', pointerEvents: 'none' }}
                        />
                      )}
                    </div>
                  </div>
                ))}
                </div>
              </div>
            );
          })}
        </Document>
      </div>

      {/* Hidden file input for DOCX importing */}
      <input
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ref={docxFileInputRef}
        onChange={handleDocxUpload}
        style={{ display: 'none' }}
      />

      {/* Hidden file input for image uploading */}
      <input
        type="file"
        accept="image/*"
        ref={imageFileInputRef}
        onChange={handleImageUpload}
        style={{ display: 'none' }}
      />

      {/* Dummy Quill to keep the toolbar permanently visible even when no text box is active */}
      <div style={{ opacity: activeBoxId ? 0 : 1, pointerEvents: activeBoxId ? 'none' : 'auto', position: 'fixed', top: -9999, left: -9999, zIndex: 9999 }}>
        <ReactQuill theme="snow" value="" modules={activeModules} />
      </div>

      {/* DOCX Parsing Overlay */}
      {isParsingDocx && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.85)', zIndex: 99999, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: 'white' }}>
          <div style={{ width: '60px', height: '60px', border: '6px solid rgba(255,255,255,0.2)', borderTop: '6px solid #0284c7', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
          <h2 style={{ marginTop: '24px', fontWeight: 'bold', letterSpacing: '1px' }}>Importing & Formatting DOCX...</h2>
          <p style={{ marginTop: '8px', color: '#d1d5db' }}>Extracting text, headings, tables, and images into proposal canvas.</p>
        </div>
      )}

    </div>
  );
}

export default ProposalGenerator;
