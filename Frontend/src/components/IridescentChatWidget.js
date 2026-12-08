import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Calendar,
  Clock,
  FileText,
  Megaphone,
  Send,
  Sparkles,
  Umbrella,
  X,
} from 'lucide-react';
import orbGif from '../assets/iridescent-orb.gif';
import icBg from '../assets/ic-bg.jpg';
import './IridescentChatWidget.css';

const ORB_FALLBACK_SRC = `${process.env.PUBLIC_URL || ''}/widget/Iridescent%20Glass%20Orb%20Animation.gif`;
const ORB_SRC = orbGif || ORB_FALLBACK_SRC;
const IC_BG_SRC = icBg || `${process.env.PUBLIC_URL || ''}/widget/ic.jpg`;
const ORB_POS_STORAGE_KEY = 'bhoomi_ai_orb_position';
const EDGE_MARGIN = 14;
const HERO_TYPE_PHRASES = [
  'AI Powered HRMS',
  'Resolve Your Confusions',
  'Ask It Professionally',
];

function getOrbSize() {
  if (typeof window !== 'undefined' && window.innerWidth <= 520) return 58;
  return 68;
}

function clampOrbPosition(x, y) {
  if (typeof window === 'undefined') return { x: 24, y: 24 };
  const size = getOrbSize();
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - size - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - size - EDGE_MARGIN);
  return {
    x: Math.min(Math.max(EDGE_MARGIN, x), maxX),
    y: Math.min(Math.max(EDGE_MARGIN, y), maxY),
  };
}

function getInitialOrbPosition() {
  if (typeof window === 'undefined') return { x: 24, y: 24 };
  try {
    const saved = localStorage.getItem(ORB_POS_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
        return clampOrbPosition(parsed.x, parsed.y);
      }
    }
  } catch {}
  const size = getOrbSize();
  return clampOrbPosition(window.innerWidth - size - 24, window.innerHeight - size - 24);
}

const DEFAULT_SUGGESTIONS = [
  { label: 'My Attendance', prompt: 'Show my attendance for today and this month' },
  { label: 'Latest Announcements', prompt: 'Show the latest company announcements' },
  { label: 'Payslip', prompt: 'Show my latest payslip summary' },
  { label: 'Leave Balance', prompt: 'What is my leave request status?' },
  { label: 'Holidays', prompt: 'What are the upcoming company holidays?' },
];

function getSuggestionIcon(label) {
  const lower = String(label || '').toLowerCase();
  if (lower.includes('attendance')) return <Clock size={12} />;
  if (lower.includes('announcement')) return <Megaphone size={12} />;
  if (lower.includes('payslip') || lower.includes('salary')) return <FileText size={12} />;
  if (lower.includes('leave')) return <Umbrella size={12} />;
  if (lower.includes('holiday')) return <Calendar size={12} />;
  return <Sparkles size={12} />;
}

const IridescentChatWidget = () => {
  const [orbPos, setOrbPos] = useState(getInitialOrbPosition);
  const [isDragging, setIsDragging] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [phraseIndex, setPhraseIndex] = useState(0);
  const [typedText, setTypedText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const didDragRef = useRef(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    const currentPhrase = HERO_TYPE_PHRASES[phraseIndex % HERO_TYPE_PHRASES.length];

    let delay = isDeleting ? 28 : 56;
    if (!isDeleting && typedText === currentPhrase) {
      delay = 1750;
    } else if (isDeleting && typedText === '') {
      delay = 260;
    }

    const timer = setTimeout(() => {
      if (!isDeleting && typedText === currentPhrase) {
        setIsDeleting(true);
      } else if (isDeleting && typedText === '') {
        setIsDeleting(false);
        setPhraseIndex((prev) => (prev + 1) % HERO_TYPE_PHRASES.length);
      } else if (isDeleting) {
        setTypedText(currentPhrase.slice(0, typedText.length - 1));
      } else {
        setTypedText(currentPhrase.slice(0, typedText.length + 1));
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [isOpen, phraseIndex, typedText, isDeleting]);

  useEffect(() => {
    const onResize = () => {
      setOrbPos((prev) => clampOrbPosition(prev.x, prev.y));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleLauncherPointerDown = useCallback(
    (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      const startX = e.clientX;
      const startY = e.clientY;
      const origX = orbPos.x;
      const origY = orbPos.y;
      let moved = false;
      didDragRef.current = false;

      const onPointerMove = (moveEvt) => {
        const dx = moveEvt.clientX - startX;
        const dy = moveEvt.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 5) {
          moved = true;
          didDragRef.current = true;
          setIsDragging(true);
        }
        if (moved) {
          setOrbPos(clampOrbPosition(origX + dx, origY + dy));
        }
      };

      const onPointerUp = (upEvt) => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        setIsDragging(false);

        if (moved) {
          const finalPos = clampOrbPosition(
            origX + (upEvt.clientX - startX),
            origY + (upEvt.clientY - startY)
          );
          setOrbPos(finalPos);
          try {
            localStorage.setItem(ORB_POS_STORAGE_KEY, JSON.stringify(finalPos));
          } catch {}
          setTimeout(() => {
            didDragRef.current = false;
          }, 0);
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerUp);
    },
    [orbPos]
  );

  const cardPositionStyle = useMemo(() => {
    if (typeof window === 'undefined') return undefined;
    const size = getOrbSize();
    const cardW = Math.min(420, window.innerWidth - 28);
    const cardH = Math.min(520, window.innerHeight - 122);
    const gap = 12;

    const rawLeft = orbPos.x + size - cardW;
    const left = Math.min(Math.max(12, rawLeft), window.innerWidth - cardW - 12);

    const preferAbove = orbPos.y - cardH - gap >= 12 || orbPos.y > window.innerHeight / 2;
    const rawTop = preferAbove ? orbPos.y - cardH - gap : orbPos.y + size + gap;
    const top = Math.min(Math.max(12, rawTop), window.innerHeight - cardH - 12);

    return { left: `${left}px`, top: `${top}px`, right: 'auto', bottom: 'auto' };
  }, [orbPos]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  return (
    <div className="bhoomi-orb-widget">
      {isOpen && (
        <div
          className="bhoomi-orb-card"
          role="dialog"
          aria-label="HRMS Bot"
          style={cardPositionStyle}
        >
          <div className="bhoomi-orb-header">
            <div className="bhoomi-orb-header-actions">
              <button
                type="button"
                className="bhoomi-orb-icon-btn"
                title="Close"
                aria-label="Close HRMS Bot"
                onClick={() => setIsOpen(false)}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="bhoomi-orb-body">
            <div className="bhoomi-orb-hero">
              <img
                src={IC_BG_SRC}
                alt=""
                aria-hidden="true"
                className="bhoomi-orb-hero-bg-img"
              />
              <h2 className="bhoomi-orb-typewriter" aria-label={HERO_TYPE_PHRASES[phraseIndex]}>
                <span>
                  {typedText}
                  <span className="bhoomi-type-cursor" aria-hidden="true" />
                </span>
              </h2>
              <p className="bhoomi-orb-subline">
                Attendance, leaves, payroll, holidays &amp; workspace insights in one place.
              </p>
            </div>
          </div>

          <div className="bhoomi-orb-suggestions">
            {DEFAULT_SUGGESTIONS.map((item) => (
              <button
                key={item.label}
                type="button"
                className="bhoomi-suggestion-pill bhoomi-suggestion-pill-disabled"
                disabled
                aria-disabled="true"
                title="HRMS Bot coming soon"
              >
                {getSuggestionIcon(item.label)}
                <span>{item.label}</span>
              </button>
            ))}
          </div>

          <div className="bhoomi-orb-composer-wrap">
            <div className="bhoomi-orb-composer-halo">
              <div className="bhoomi-orb-composer">
                <textarea
                  rows={2}
                  disabled
                  readOnly
                  className="bhoomi-orb-textarea"
                  placeholder="HRMS Bot coming soon..."
                  value=""
                />

                <div className="bhoomi-orb-toolbar">
                  <div className="bhoomi-orb-toolbar-group">
                    <button
                      type="button"
                      className="bhoomi-tool-pill"
                      disabled
                      title="HRMS Bot coming soon"
                    >
                      <AudioLines size={12} />
                      <span>Voice</span>
                    </button>

                    <button
                      type="button"
                      className="bhoomi-send-pill"
                      disabled
                      title="HRMS Bot coming soon"
                    >
                      <Send size={12} />
                      <span>Send</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        className={`bhoomi-orb-launcher ${isDragging ? 'dragging' : ''}`}
        style={{ left: `${orbPos.x}px`, top: `${orbPos.y}px` }}
        aria-label={isOpen ? 'Close HRMS Bot' : 'Open HRMS Bot'}
        title="HRMS Bot"
        onPointerDown={handleLauncherPointerDown}
        onClick={() => {
          if (didDragRef.current) return;
          setIsOpen((prev) => !prev);
        }}
      >
        <img
          src={ORB_SRC}
          alt="HRMS Bot"
          className="bhoomi-orb-launcher-img"
          draggable={false}
        />
      </button>
    </div>
  );
};

export default IridescentChatWidget;
