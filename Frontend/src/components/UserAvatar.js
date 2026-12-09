import React, { useState, useEffect } from 'react';

/**
 * Reusable circular user avatar that displays the Cloudflare R2 profile picture
 * when available, falling back cleanly to custom fallback JSX, initials, or a user icon.
 */
export default function UserAvatar({
  user,
  src,
  name,
  size = 36,
  bg = '#166534',
  color = '#ffffff',
  fontSize,
  className = '',
  style = {},
  fallback = null,
  title
}) {
  const imageUrl = src || user?.profileImage || user?.avatar || user?.image || user?.photo || '';
  const [imgError, setImgError] = useState(false);
  const [isPortrait, setIsPortrait] = useState(false);

  useEffect(() => {
    setImgError(false);
    setIsPortrait(false);
  }, [imageUrl]);

  const fullName = name || (user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() : '') || 'User';
  const initials = fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('') || 'U';

  const hasValidImage = Boolean(imageUrl && !imgError);

  return (
    <div
      className={className}
      title={title || fullName}
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        overflow: 'hidden',
        background: hasValidImage ? (isPortrait ? '#ffffff' : '#f1f5f9') : bg,
        color,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        fontWeight: 600,
        fontSize: fontSize || Math.max(10, Math.round(size * 0.38)),
        userSelect: 'none',
        ...style
      }}
    >
      {hasValidImage ? (
        <img
          src={imageUrl}
          alt={fullName}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalHeight > naturalWidth) setIsPortrait(true);
          }}
          onError={() => setImgError(true)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: isPortrait ? 'contain' : 'cover',
            objectPosition: 'center top',
            transform: isPortrait ? 'scale(1.16)' : undefined,
            transformOrigin: isPortrait ? 'center top' : undefined,
            display: 'block'
          }}
        />
      ) : fallback ? (
        fallback
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}
