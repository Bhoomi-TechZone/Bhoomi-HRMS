import React, { useEffect, useState } from 'react';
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
const HERO_TYPE_PHRASES = [
  'AI Powered HRMS',
  'Resolve Your Confusions',
  'Ask It Professionally',
];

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
  const [isOpen, setIsOpen] = useState(false);
  const [phraseIndex, setPhraseIndex] = useState(0);
  const [typedText, setTypedText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    try {
      localStorage.removeItem('bhoomi_ai_orb_position');
    } catch {}
  }, []);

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
        className="bhoomi-orb-launcher"
        aria-label={isOpen ? 'Close HRMS Bot' : 'Open HRMS Bot'}
        title="HRMS Bot"
        onClick={() => setIsOpen((prev) => !prev)}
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
