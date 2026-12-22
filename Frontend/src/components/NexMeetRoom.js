import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Hand,
  MonitorUp,
  MonitorOff,
  Users,
  MessageSquare,
  Info,
  UserPlus,
  VolumeX,
  ShieldCheck,
  Copy,
  Check,
  X,
  Send,
  Clock,
  SlidersHorizontal,
  Wifi,
} from 'lucide-react';
import { Room, RoomEvent, Track, VideoPresets } from 'livekit-client';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import UserAvatar from './UserAvatar';
import './NexMeetRoom.css';

const AVATAR_PALETTE = [
  { bg: '#dcfce7', color: '#166534' },
  { bg: '#dbeafe', color: '#1d4ed8' },
  { bg: '#fef3c7', color: '#b45309' },
  { bg: '#f3e8ff', color: '#7e22ce' },
  { bg: '#ffe4e6', color: '#be123c' },
];

const formatElapsed = (seconds) => {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
};

const safeParseMetadata = (raw) => {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
};

function LiveKitMediaElement({ track, isAudio = false, muted = false, className = '' }) {
  const elRef = useRef(null);

  useEffect(() => {
    const el = elRef.current;
    if (!track || !el) return undefined;
    track.attach(el);
    return () => {
      try {
        track.detach(el);
      } catch {
        // Ignore cleanup errors if element already unmounted
      }
    };
  }, [track]);

  if (!track) return null;
  if (isAudio) {
    return <audio ref={elRef} autoPlay playsInline style={{ display: 'none' }} />;
  }
  return <video ref={elRef} autoPlay playsInline muted={muted} className={className} />;
}

function StreamMediaElement({ stream, isAudio = false, muted = false, className = '' }) {
  const elRef = useRef(null);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    el.srcObject = stream || null;
  }, [stream]);

  if (!stream) return null;
  if (isAudio) {
    return <audio ref={elRef} autoPlay playsInline style={{ display: 'none' }} />;
  }
  return <video ref={elRef} autoPlay playsInline muted={muted} className={className} />;
}

function NexMeetRoom({
  meeting,
  currentUser,
  branches = [],
  resolveParticipantProfile,
  onAddParticipants,
  onSendMessage,
  onMeetingSync,
  onLeave,
}) {
  const { socket } = useAuth();
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [allMuted, setAllMuted] = useState(false);
  const [hostControlsOn, setHostControlsOn] = useState(true);
  const [mediaNotice, setMediaNotice] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  // SFU / WebRTC runtime state
  const [transportMode, setTransportMode] = useState('connecting'); // connecting | livekit | p2p
  const [livekitParticipants, setLivekitParticipants] = useState([]);
  const [activeSpeakerIds, setActiveSpeakerIds] = useState(() => new Set());
  const [localLivekitVideoTrack, setLocalLivekitVideoTrack] = useState(null);
  const [localLivekitScreenTrack, setLocalLivekitScreenTrack] = useState(null);

  // Socket.IO P2P fallback peers state
  const [socketPeers, setSocketPeers] = useState([]);
  const [remoteStreamsBySocket, setRemoteStreamsBySocket] = useState({});

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState('people'); // people | chat | details

  // Dynamic Add-People Picker (real active employees fetched per branch)
  const [showAddPeople, setShowAddPeople] = useState(false);
  const [addBranchId, setAddBranchId] = useState('all');
  const [addSearch, setAddSearch] = useState('');
  const [branchEmployees, setBranchEmployees] = useState([]);
  const [loadingBranchEmployees, setLoadingBranchEmployees] = useState(false);

  // Chat state (synced from meeting messages in MongoDB + Socket.IO push)
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState([]);
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const localVideoRef = useRef(null);
  const screenVideoRef = useRef(null);
  const localStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const lkRoomRef = useRef(null);
  const peerConnectionsRef = useRef(new Map());
  const iceServersRef = useRef([{ urls: 'stun:stun.l.google.com:19302' }]);
  const sidebarOpenRef = useRef(sidebarOpen);
  const sidebarTabRef = useRef(sidebarTab);

  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    sidebarTabRef.current = sidebarTab;
  }, [sidebarOpen, sidebarTab]);

  const onLeaveRef = useRef(onLeave);
  useEffect(() => {
    onLeaveRef.current = onLeave;
  }, [onLeave]);

  const currentUserName = useMemo(() => {
    const full = `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim();
    return full || currentUser?.email || 'You';
  }, [currentUser]);

  const myUserId = useMemo(
    () => String(currentUser?._id || currentUser?.id || ''),
    [currentUser]
  );

  // Call duration timer
  useEffect(() => {
    const id = setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
    return () => clearInterval(id);
  }, []);

  // Sync messages when meeting prop updates
  useEffect(() => {
    const serverMessages = Array.isArray(meeting?.messages) ? meeting.messages : [];
    setChatMessages(
      serverMessages.map((m, idx) => ({
        id: m.id || `msg-${idx}`,
        sender: m.senderName || 'Participant',
        time: m.time || '',
        text: m.text,
        isMine: Boolean(myUserId && m.sender && String(m.sender) === myUserId),
      }))
    );
  }, [meeting?.messages, myUserId]);

  const stopAllMedia = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    peerConnectionsRef.current.forEach((pc) => {
      try {
        pc.close();
      } catch {
        // Ignore close errors
      }
    });
    peerConnectionsRef.current.clear();
    if (lkRoomRef.current) {
      try {
        lkRoomRef.current.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      lkRoomRef.current = null;
    }
  }, []);

  useEffect(() => () => stopAllMedia(), [stopAllMedia]);

  // Snapshot LiveKit remote & local track states cleanly into React state
  const syncLivekitState = useCallback((room) => {
    if (!room) return;
    const remotes = Array.from(room.remoteParticipants.values()).map((rp) => {
      const meta = safeParseMetadata(rp.metadata);
      const camPub = rp.getTrackPublication(Track.Source.Camera);
      const micPub = rp.getTrackPublication(Track.Source.Microphone);
      const screenPub = rp.getTrackPublication(Track.Source.ScreenShare);
      return {
        identity: rp.identity,
        name: meta.name || rp.name || 'Employee',
        role: meta.role || 'Employee',
        email: meta.email || '',
        profileImage: meta.profileImage || '',
        camTrack: camPub?.isSubscribed && !camPub?.isMuted ? camPub.videoTrack : null,
        micTrack: micPub?.isSubscribed ? micPub.audioTrack : null,
        screenTrack: screenPub?.isSubscribed ? screenPub.videoTrack : null,
        micOn: Boolean(micPub && !micPub.isMuted),
        camOn: Boolean(camPub && !camPub.isMuted),
      };
    });
    setLivekitParticipants(remotes);

    const localCamPub = room.localParticipant?.getTrackPublication(Track.Source.Camera);
    const localScreenPub = room.localParticipant?.getTrackPublication(Track.Source.ScreenShare);
    setLocalLivekitVideoTrack(localCamPub && !localCamPub.isMuted ? localCamPub.videoTrack : null);
    setLocalLivekitScreenTrack(localScreenPub ? localScreenPub.videoTrack : null);
  }, []);

  // Create RTCPeerConnection helper for P2P fallback when LiveKit env vars are not yet configured
  const createPeerConnection = useCallback((targetSocketId, shouldOffer) => {
    if (!socket || !meeting?.id || !targetSocketId) return null;
    if (peerConnectionsRef.current.has(targetSocketId)) {
      return peerConnectionsRef.current.get(targetSocketId);
    }

    const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
    peerConnectionsRef.current.set(targetSocketId, pc);

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, localStreamRef.current);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit('meeting:signal', {
          meetingId: meeting.id,
          targetSocketId,
          signal: { type: 'candidate', candidate: event.candidate },
        });
      }
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) {
        setRemoteStreamsBySocket((prev) => ({ ...prev, [targetSocketId]: stream }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        setRemoteStreamsBySocket((prev) => {
          const next = { ...prev };
          delete next[targetSocketId];
          return next;
        });
      }
    };

    if (shouldOffer) {
      pc.createOffer()
        .then((offer) => pc.setLocalDescription(offer).then(() => offer))
        .then((offer) => {
          socket.emit('meeting:signal', {
            meetingId: meeting.id,
            targetSocketId,
            signal: { type: 'offer', sdp: offer },
          });
        })
        .catch(() => {});
    }

    return pc;
  }, [socket, meeting?.id]);

  // Connect to LiveKit SFU (if configured) + Socket.IO room signaling & live sync
  useEffect(() => {
    if (!meeting?.id) return undefined;
    let cancelled = false;

    const meetingId = meeting.id;

    if (socket) {
      socket.emit('meeting:join-room', { meetingId, micOn: false, camOn: false, handRaised: false });
    }

    api.post(`/meetings/${meetingId}/token`)
      .then(async (res) => {
        if (cancelled) return;
        const data = res?.data || {};
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceServersRef.current = data.iceServers;
        }

        if (data.sfuConfigured && data.livekitUrl && data.token) {
          const room = new Room({
            adaptiveStream: true,
            dynacast: true,
            videoCaptureDefaults: {
              resolution: VideoPresets.h720.resolution,
            },
          });
          lkRoomRef.current = room;

          const refresh = () => {
            if (!cancelled) syncLivekitState(room);
          };

          room
            .on(RoomEvent.ParticipantConnected, refresh)
            .on(RoomEvent.ParticipantDisconnected, refresh)
            .on(RoomEvent.TrackSubscribed, refresh)
            .on(RoomEvent.TrackUnsubscribed, refresh)
            .on(RoomEvent.TrackMuted, refresh)
            .on(RoomEvent.TrackUnmuted, refresh)
            .on(RoomEvent.LocalTrackPublished, refresh)
            .on(RoomEvent.LocalTrackUnpublished, refresh)
            .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
              if (!cancelled) {
                setActiveSpeakerIds(new Set(speakers.map((s) => s.identity)));
              }
            })
            .on(RoomEvent.Disconnected, () => {
              if (!cancelled) setLivekitParticipants([]);
            });

          await room.connect(data.livekitUrl, data.token);
          if (cancelled) {
            room.disconnect();
            return;
          }
          setTransportMode('livekit');
          syncLivekitState(room);
        } else {
          setTransportMode('p2p');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.response?.status === 410) {
          stopAllMedia();
          onLeaveRef.current?.(false);
          return;
        }
        setTransportMode('p2p');
      });

    return () => {
      cancelled = true;
      if (socket) {
        socket.emit('meeting:leave-room', { meetingId });
      }
      if (lkRoomRef.current) {
        try {
          lkRoomRef.current.disconnect();
        } catch {
          // Ignore cleanup errors
        }
        lkRoomRef.current = null;
      }
    };
  }, [meeting?.id, socket, syncLivekitState, stopAllMedia]);

  // Socket.IO room event listeners (live peer state, P2P fallback signaling, chat push, mute-all)
  useEffect(() => {
    if (!socket || !meeting?.id) return undefined;

    const handleRoomPeers = ({ meetingId, peers }) => {
      if (meetingId !== meeting.id) return;
      const list = Array.isArray(peers) ? peers : [];
      setSocketPeers(list);
      if (!lkRoomRef.current) {
        list.forEach((p) => {
          if (p.socketId) createPeerConnection(p.socketId, true);
        });
      }
    };

    const handlePeerJoined = ({ meetingId, peer }) => {
      if (meetingId !== meeting.id || !peer) return;
      setSocketPeers((prev) => {
        const filtered = prev.filter((p) => p.socketId !== peer.socketId);
        return [...filtered, peer];
      });
    };

    const handlePeerLeft = ({ meetingId, socketId }) => {
      if (meetingId !== meeting.id || !socketId) return;
      setSocketPeers((prev) => prev.filter((p) => p.socketId !== socketId));
      const pc = peerConnectionsRef.current.get(socketId);
      if (pc) {
        pc.close();
        peerConnectionsRef.current.delete(socketId);
      }
      setRemoteStreamsBySocket((prev) => {
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
    };

    const handlePeerState = ({ meetingId, peer }) => {
      if (meetingId !== meeting.id || !peer) return;
      setSocketPeers((prev) => {
        const exists = prev.some((p) => p.socketId === peer.socketId);
        if (!exists) return [...prev, peer];
        return prev.map((p) => (p.socketId === peer.socketId ? peer : p));
      });
    };

    const handleForceMute = async ({ meetingId, byName }) => {
      if (meetingId !== meeting.id) return;
      if (lkRoomRef.current?.localParticipant) {
        await lkRoomRef.current.localParticipant.setMicrophoneEnabled(false).catch(() => {});
      }
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((t) => t.stop());
      }
      setMicOn(false);
      setMediaNotice(`Microphone muted by ${byName || 'Host'}.`);
      socket.emit('meeting:state-update', { meetingId: meeting.id, micOn: false });
    };

    const handleSignal = async ({ meetingId, fromSocketId, signal }) => {
      if (meetingId !== meeting.id || !fromSocketId || !signal || lkRoomRef.current) return;
      const pc = createPeerConnection(fromSocketId, false);
      if (!pc) return;
      try {
        if (signal.type === 'offer' && signal.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('meeting:signal', {
            meetingId: meeting.id,
            targetSocketId: fromSocketId,
            signal: { type: 'answer', sdp: answer },
          });
        } else if (signal.type === 'answer' && signal.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        } else if (signal.type === 'candidate' && signal.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
        }
      } catch {
        // Ignore transient ICE negotiation errors
      }
    };

    const handleLiveChat = ({ meetingId, messages }) => {
      if (meetingId !== meeting.id || !Array.isArray(messages)) return;
      setChatMessages(
        messages.map((m, idx) => ({
          id: m.id || `msg-${idx}`,
          sender: m.senderName || 'Participant',
          time: m.time || '',
          text: m.text,
          isMine: Boolean(myUserId && m.sender && String(m.sender) === myUserId),
        }))
      );
      if (!sidebarOpenRef.current || sidebarTabRef.current !== 'chat') {
        setUnreadChatCount((prev) => prev + 1);
      }
    };

    const handleMeetingUpdated = ({ meeting: updated }) => {
      if (updated?.id === meeting.id) {
        onMeetingSync?.(updated);
      }
    };

    const handleMeetingEnded = ({ meetingId }) => {
      if (meetingId === meeting.id) {
        stopAllMedia();
        onLeave?.(false);
      }
    };

    socket.on('meeting:room-peers', handleRoomPeers);
    socket.on('meeting:peer-joined', handlePeerJoined);
    socket.on('meeting:peer-left', handlePeerLeft);
    socket.on('meeting:peer-state', handlePeerState);
    socket.on('meeting:force-mute', handleForceMute);
    socket.on('meeting:signal', handleSignal);
    socket.on('meeting:chat-message', handleLiveChat);
    socket.on('meeting:updated', handleMeetingUpdated);
    socket.on('meeting:ended', handleMeetingEnded);

    return () => {
      socket.off('meeting:room-peers', handleRoomPeers);
      socket.off('meeting:peer-joined', handlePeerJoined);
      socket.off('meeting:peer-left', handlePeerLeft);
      socket.off('meeting:peer-state', handlePeerState);
      socket.off('meeting:force-mute', handleForceMute);
      socket.off('meeting:signal', handleSignal);
      socket.off('meeting:chat-message', handleLiveChat);
      socket.off('meeting:updated', handleMeetingUpdated);
      socket.off('meeting:ended', handleMeetingEnded);
    };
  }, [socket, meeting?.id, myUserId, createPeerConnection, onMeetingSync, stopAllMedia, onLeave]);

  // Dynamically fetch real employees for selected branch when Add People opens or branch changes
  useEffect(() => {
    if (!showAddPeople) return undefined;
    let isMounted = true;
    setLoadingBranchEmployees(true);
    const params = addBranchId && addBranchId !== 'all' ? { branch: addBranchId } : {};
    api.get('/employees/list', { params })
      .then((res) => {
        if (isMounted && Array.isArray(res?.data)) {
          setBranchEmployees(res.data);
        }
      })
      .catch(() => {
        if (isMounted) setBranchEmployees([]);
      })
      .finally(() => {
        if (isMounted) setLoadingBranchEmployees(false);
      });
    return () => {
      isMounted = false;
    };
  }, [showAddPeople, addBranchId]);

  const emitLocalState = useCallback((patch) => {
    if (socket && meeting?.id) {
      socket.emit('meeting:state-update', { meetingId: meeting.id, ...patch });
    }
  }, [socket, meeting?.id]);

  const handleToggleCam = async () => {
    setMediaNotice('');
    const nextCam = !camOn;

    if (lkRoomRef.current?.localParticipant) {
      try {
        await lkRoomRef.current.localParticipant.setCameraEnabled(nextCam);
        setCamOn(nextCam);
        emitLocalState({ camOn: nextCam });
        syncLivekitState(lkRoomRef.current);
      } catch {
        setMediaNotice('Camera permission blocked or no camera device detected. Showing profile avatar instead.');
        setCamOn(false);
      }
      return;
    }

    if (!nextCam) {
      if (localStreamRef.current) {
        localStreamRef.current.getVideoTracks().forEach((t) => {
          t.stop();
          localStreamRef.current.removeTrack(t);
        });
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      setCamOn(false);
      emitLocalState({ camOn: false });
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaNotice('Camera preview requires a secure HTTPS or localhost context.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      if (!localStreamRef.current) {
        localStreamRef.current = stream;
      } else {
        stream.getVideoTracks().forEach((t) => localStreamRef.current.addTrack(t));
      }
      peerConnectionsRef.current.forEach((pc) => {
        const videoTrack = localStreamRef.current.getVideoTracks()[0];
        if (videoTrack) {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender) sender.replaceTrack(videoTrack).catch(() => {});
          else pc.addTrack(videoTrack, localStreamRef.current);
        }
      });
      setCamOn(true);
      emitLocalState({ camOn: true });
      requestAnimationFrame(() => {
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = localStreamRef.current;
        }
      });
    } catch {
      setMediaNotice('Camera permission blocked or no camera device detected. Showing profile avatar instead.');
      setCamOn(false);
    }
  };

  const handleToggleMic = async () => {
    setMediaNotice('');
    const nextMic = !micOn;

    if (lkRoomRef.current?.localParticipant) {
      try {
        await lkRoomRef.current.localParticipant.setMicrophoneEnabled(nextMic);
        setMicOn(nextMic);
        emitLocalState({ micOn: nextMic });
        syncLivekitState(lkRoomRef.current);
      } catch {
        setMediaNotice('Microphone permission blocked or no microphone detected.');
        setMicOn(false);
      }
      return;
    }

    if (!nextMic) {
      if (localStreamRef.current) {
        localStreamRef.current.getAudioTracks().forEach((t) => {
          t.stop();
          localStreamRef.current.removeTrack(t);
        });
      }
      setMicOn(false);
      emitLocalState({ micOn: false });
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setMediaNotice('Microphone access requires a secure HTTPS or localhost context.');
      return;
    }

    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (localStreamRef.current) {
        audioStream.getAudioTracks().forEach((track) => localStreamRef.current.addTrack(track));
      } else {
        localStreamRef.current = audioStream;
      }
      peerConnectionsRef.current.forEach((pc) => {
        const audioTrack = localStreamRef.current.getAudioTracks()[0];
        if (audioTrack) {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) sender.replaceTrack(audioTrack).catch(() => {});
          else pc.addTrack(audioTrack, localStreamRef.current);
        }
      });
      setMicOn(true);
      emitLocalState({ micOn: true });
    } catch {
      setMediaNotice('Microphone permission blocked or no microphone detected.');
      setMicOn(false);
    }
  };

  const handleToggleScreenShare = async () => {
    setMediaNotice('');
    const nextScreen = !screenSharing;

    if (lkRoomRef.current?.localParticipant) {
      try {
        await lkRoomRef.current.localParticipant.setScreenShareEnabled(nextScreen);
        setScreenSharing(nextScreen);
        emitLocalState({ screenSharing: nextScreen });
        syncLivekitState(lkRoomRef.current);
      } catch {
        setScreenSharing(false);
      }
      return;
    }

    if (!nextScreen) {
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      setScreenSharing(false);
      emitLocalState({ screenSharing: false });
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setMediaNotice('Screen sharing is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      screenStreamRef.current = stream;
      const [videoTrack] = stream.getVideoTracks();
      if (videoTrack) {
        videoTrack.onended = () => {
          screenStreamRef.current = null;
          setScreenSharing(false);
          emitLocalState({ screenSharing: false });
        };
      }
      setScreenSharing(true);
      emitLocalState({ screenSharing: true });
      requestAnimationFrame(() => {
        if (screenVideoRef.current) {
          screenVideoRef.current.srcObject = stream;
        }
      });
    } catch {
      setScreenSharing(false);
    }
  };

  const handleToggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    emitLocalState({ handRaised: next });
  };

  const handleMuteAll = () => {
    const nextMuted = !allMuted;
    setAllMuted(nextMuted);
    if (nextMuted && socket && meeting?.id) {
      socket.emit('meeting:mute-all', { meetingId: meeting.id });
    }
  };

  const handleLeaveCall = (endForAll = false) => {
    if (socket && meeting?.id) {
      socket.emit('meeting:leave-room', { meetingId: meeting.id });
    }
    stopAllMedia();
    onLeave?.(Boolean(endForAll));
  };

  const roleNameLower = String(currentUser?.role?.name || '').toLowerCase().trim();
  const canEndForAll = String(meeting?.host || '') === myUserId
    || ['admin', 'super admin', 'director'].includes(roleNameLower)
    || Boolean(currentUser?.isAdmin);

  const handleCopyInvite = () => {
    if (!meeting?.meetingLink) return;
    navigator.clipboard?.writeText(meeting.meetingLink).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleSendChat = async (e) => {
    e.preventDefault();
    const trimmed = chatInput.trim();
    if (!trimmed) return;
    setChatInput('');
    if (onSendMessage) {
      try {
        await onSendMessage(meeting.id, trimmed);
        return;
      } catch {
        // Fallback local append if transient network error occurs
      }
    }
    setChatMessages((prev) => [
      ...prev,
      {
        id: `msg-${Date.now()}`,
        sender: `${currentUserName} (You)`,
        time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        text: trimmed,
        isMine: true,
      },
    ]);
  };

  const participants = useMemo(() => {
    const raw = Array.isArray(meeting?.participants) ? meeting.participants : [];
    return raw.map((p) => (resolveParticipantProfile ? resolveParticipantProfile(p) : p));
  }, [meeting, resolveParticipantProfile]);

  const handStateByUserId = useMemo(() => {
    const map = new Map();
    socketPeers.forEach((sp) => {
      if (sp.userId) map.set(String(sp.userId), sp);
    });
    return map;
  }, [socketPeers]);

  // Unified list of live remote peers currently connected in room (either LiveKit SFU or Socket.IO P2P)
  const liveConnectedPeers = useMemo(() => {
    if (transportMode === 'livekit' && livekitParticipants.length > 0) {
      return livekitParticipants.map((lp) => {
        const peerState = handStateByUserId.get(String(lp.identity));
        return {
          key: lp.identity,
          userId: lp.identity,
          name: lp.name,
          role: lp.role,
          email: lp.email,
          profileImage: lp.profileImage,
          micOn: lp.micOn,
          camOn: lp.camOn,
          handRaised: Boolean(peerState?.handRaised),
          isSpeaking: activeSpeakerIds.has(lp.identity),
          livekitCamTrack: lp.camTrack,
          livekitMicTrack: lp.micTrack,
          livekitScreenTrack: lp.screenTrack,
          p2pStream: null,
        };
      });
    }

    return socketPeers
      .filter((sp) => String(sp.userId) !== myUserId)
      .map((sp) => ({
        key: sp.socketId,
        userId: sp.userId,
        name: sp.name,
        role: sp.role,
        email: sp.email,
        profileImage: sp.profileImage,
        micOn: Boolean(sp.micOn),
        camOn: Boolean(sp.camOn),
        handRaised: Boolean(sp.handRaised),
        isSpeaking: false,
        livekitCamTrack: null,
        livekitMicTrack: null,
        livekitScreenTrack: null,
        p2pStream: remoteStreamsBySocket[sp.socketId] || null,
      }));
  }, [transportMode, livekitParticipants, socketPeers, handStateByUserId, activeSpeakerIds, remoteStreamsBySocket, myUserId]);

  const connectedUserIdSet = useMemo(
    () => new Set([myUserId, ...liveConnectedPeers.map((p) => String(p.userId))].filter(Boolean)),
    [myUserId, liveConnectedPeers]
  );

  const remoteScreenShare = useMemo(
    () => liveConnectedPeers.find((p) => p.livekitScreenTrack),
    [liveConnectedPeers]
  );

  const isAnyScreenPresenting = Boolean(screenSharing || localLivekitScreenTrack || remoteScreenShare);

  const waitingInvitedParticipants = useMemo(
    () => participants.filter((p) => !connectedUserIdSet.has(String(p.user || p.id || ''))),
    [participants, connectedUserIdSet]
  );

  const filteredAddEmployees = useMemo(() => {
    const q = addSearch.trim().toLowerCase();
    return branchEmployees.filter((emp) => {
      if (!q) return true;
      const text = `${emp.firstName || ''} ${emp.lastName || ''} ${emp.employeeId || ''} ${emp.officialEmail || emp.email || ''} ${emp.branch?.branchName || ''}`.toLowerCase();
      return text.includes(q);
    });
  }, [branchEmployees, addSearch]);

  const existingIds = useMemo(
    () => new Set(participants.map((p) => String(p.user || p.id))),
    [participants]
  );

  const handleInviteEmployee = (emp) => {
    const empId = String(emp._id || emp.id);
    if (existingIds.has(empId)) return;
    const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email || 'Employee';
    onAddParticipants?.(meeting.id, {
      id: empId,
      name: fullName,
      role: emp.designation || emp.department || 'Employee',
      branchName: emp.branch?.branchName || '',
      email: emp.officialEmail || emp.email || '',
      profileImage: emp.profileImage || '',
      status: 'invited',
    });
  };

  const openPanelTab = (tab) => {
    if (sidebarOpen && sidebarTab === tab) {
      setSidebarOpen(false);
    } else {
      setSidebarTab(tab);
      setSidebarOpen(true);
      if (tab === 'chat') setUnreadChatCount(0);
    }
  };

  if (!meeting) return null;

  return (
    <div className="nexmeet-room-overlay" role="dialog" aria-label={`NexMeet room for ${meeting.title}`}>
      {/* Top Studio Header */}
      <header className="nexmeet-room-topbar">
        <div className="nexmeet-room-brand-left">
          <div className="nexmeet-room-logo">
            <Video size={18} strokeWidth={2} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="nexmeet-room-heading">{meeting.title}</div>
            <div className="nexmeet-room-submeta">
              <span className="nexmeet-live-pill">
                <span className="nexmeet-live-dot" />
                <span>LIVE</span>
              </span>
              <span className={`nexmeet-sfu-pill ${transportMode === 'livekit' ? 'sfu' : 'p2p'}`}>
                <Wifi size={11} />
                <span>
                  {transportMode === 'livekit'
                    ? 'SFU Connected'
                    : (transportMode === 'connecting' ? 'Connecting...' : 'WebRTC P2P')}
                </span>
              </span>
              <span className="nexmeet-timer-pill">
                <Clock size={12} />
                <span>{formatElapsed(elapsedSec)}</span>
              </span>
              <span>Host: {meeting.hostName}</span>
            </div>
          </div>
        </div>

        <div className="nexmeet-room-top-actions">
          <button type="button" className="nexmeet-top-btn" onClick={handleCopyInvite}>
            {copiedLink ? <Check size={14} style={{ color: '#166534' }} /> : <Copy size={14} />}
            <span>{copiedLink ? 'Invite Copied' : 'Share Invite'}</span>
          </button>
          {canEndForAll && liveConnectedPeers.length > 0 && (
            <button
              type="button"
              className="nexmeet-top-leave-btn"
              onClick={() => handleLeaveCall(true)}
              title="End meeting for all participants and expire link"
            >
              <PhoneOff size={14} />
              <span>End for All</span>
            </button>
          )}
          <button
            type="button"
            className="nexmeet-top-leave-btn"
            onClick={() => handleLeaveCall(false)}
          >
            <PhoneOff size={14} />
            <span>{liveConnectedPeers.length === 0 ? 'End Meeting' : 'Leave'}</span>
          </button>
        </div>
      </header>

      {/* Main Workspace: Stage + White Right Sidebar */}
      <div className="nexmeet-room-main">
        <section className="nexmeet-stage-wrap">
          {mediaNotice && (
            <div className="nexmeet-media-notice">
              <span>{mediaNotice}</span>
              <button
                type="button"
                onClick={() => setMediaNotice('')}
                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#92400e', padding: 0 }}
              >
                <X size={14} />
              </button>
            </div>
          )}

          {isAnyScreenPresenting && (
            <div className="nexmeet-screenshare-box">
              {localLivekitScreenTrack ? (
                <LiveKitMediaElement track={localLivekitScreenTrack} muted className="nexmeet-screenshare-video" />
              ) : remoteScreenShare?.livekitScreenTrack ? (
                <LiveKitMediaElement track={remoteScreenShare.livekitScreenTrack} muted className="nexmeet-screenshare-video" />
              ) : (
                <video ref={screenVideoRef} autoPlay playsInline muted className="nexmeet-screenshare-video" />
              )}
              <div className="nexmeet-screenshare-badge">
                <MonitorUp size={13} />
                <span>
                  {remoteScreenShare
                    ? `${remoteScreenShare.name} is presenting`
                    : 'You are presenting your screen'}
                </span>
              </div>
            </div>
          )}

          <div className={`nexmeet-video-grid${isAnyScreenPresenting ? ' compact-strip' : ''}`}>
            {/* Current User Tile */}
            <div className={`nexmeet-tile${micOn ? ' speaking' : ''}`}>
              {localLivekitVideoTrack ? (
                <LiveKitMediaElement track={localLivekitVideoTrack} muted className="nexmeet-tile-video" />
              ) : camOn ? (
                <video ref={localVideoRef} autoPlay playsInline muted className="nexmeet-tile-video" />
              ) : (
                <div className="nexmeet-tile-center">
                  <UserAvatar
                    user={currentUser}
                    name={currentUserName}
                    size={isAnyScreenPresenting ? 54 : 82}
                    bg="#166534"
                    color="#ffffff"
                  />
                  <span className="nexmeet-tile-role">{currentUser?.designation || 'Participant'}</span>
                </div>
              )}

              <div className="nexmeet-tile-top-right">
                {handRaised && (
                  <span className="nexmeet-hand-badge">
                    <Hand size={12} />
                    <span>Hand Raised</span>
                  </span>
                )}
              </div>

              <div className="nexmeet-tile-label">
                <span className={`nexmeet-tile-mic-dot ${micOn ? 'live' : 'muted'}`}>
                  {micOn ? <Mic size={11} /> : <MicOff size={11} />}
                </span>
                <span>{currentUserName} (You)</span>
              </div>
            </div>

            {/* Live Connected Remote Participants (SFU or P2P streams) */}
            {liveConnectedPeers.map((peer, idx) => {
              const pal = AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
              const hasRemoteVideo = Boolean(peer.livekitCamTrack || (peer.camOn && peer.p2pStream));
              return (
                <div key={peer.key} className={`nexmeet-tile${peer.isSpeaking ? ' speaking' : ''}`}>
                  {peer.livekitMicTrack && (
                    <LiveKitMediaElement track={peer.livekitMicTrack} isAudio />
                  )}
                  {peer.p2pStream && !peer.livekitCamTrack && (
                    <StreamMediaElement stream={peer.p2pStream} isAudio />
                  )}

                  {peer.livekitCamTrack ? (
                    <LiveKitMediaElement
                      track={peer.livekitCamTrack}
                      muted
                      className="nexmeet-tile-video remote"
                    />
                  ) : hasRemoteVideo && peer.p2pStream ? (
                    <StreamMediaElement
                      stream={peer.p2pStream}
                      muted
                      className="nexmeet-tile-video remote"
                    />
                  ) : (
                    <div className="nexmeet-tile-center">
                      <UserAvatar
                        src={peer.profileImage}
                        name={peer.name}
                        size={isAnyScreenPresenting ? 54 : 80}
                        bg={pal.bg}
                        color={pal.color}
                      />
                      <span className="nexmeet-tile-role">{peer.role || 'Employee'}</span>
                    </div>
                  )}

                  <div className="nexmeet-tile-top-right">
                    {peer.handRaised && (
                      <span className="nexmeet-hand-badge">
                        <Hand size={12} />
                        <span>Hand Raised</span>
                      </span>
                    )}
                  </div>

                  <div className="nexmeet-tile-label">
                    <span className={`nexmeet-tile-mic-dot ${peer.micOn ? 'live' : 'muted'}`}>
                      {peer.micOn ? <Mic size={11} /> : <MicOff size={11} />}
                    </span>
                    <span>{peer.name}</span>
                  </div>
                </div>
              );
            })}

            {/* Invited / Waiting Tiles (up to 4 preview tiles) */}
            {waitingInvitedParticipants.slice(0, 4).map((p, idx) => {
              const pal = AVATAR_PALETTE[(idx + 2) % AVATAR_PALETTE.length];
              return (
                <div key={`wait-${p.id || idx}`} className="nexmeet-tile waiting">
                  <div className="nexmeet-tile-center">
                    <UserAvatar
                      src={p.profileImage}
                      name={p.name}
                      size={isAnyScreenPresenting ? 50 : 72}
                      bg={pal.bg}
                      color={pal.color}
                    />
                    <span className="nexmeet-tile-role">
                      {p.status === 'joined' ? 'Connected earlier' : 'Invited · Waiting to join'}
                    </span>
                  </div>
                  <div className="nexmeet-tile-label">
                    <span>{p.name}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* White Right Sidebar (People / Chat / Details) */}
        {sidebarOpen && (
          <aside className="nexmeet-sidebar">
            <div className="nexmeet-sidebar-header">
              <span className="nexmeet-sidebar-title">
                {sidebarTab === 'people'
                  ? 'People'
                  : sidebarTab === 'chat'
                    ? 'In-call messages'
                    : 'Meeting details'}
              </span>
              <button
                type="button"
                className="meetings-modal-close"
                style={{ width: '30px', height: '30px' }}
                onClick={() => setSidebarOpen(false)}
                aria-label="Close side panel"
              >
                <X size={15} />
              </button>
            </div>

            <div className="nexmeet-sidebar-tabs">
              <button
                type="button"
                className={`nexmeet-sidebar-tab ${sidebarTab === 'people' ? 'active' : ''}`}
                onClick={() => setSidebarTab('people')}
              >
                <Users size={15} />
                <span>People ({1 + liveConnectedPeers.length})</span>
              </button>
              <button
                type="button"
                className={`nexmeet-sidebar-tab ${sidebarTab === 'chat' ? 'active' : ''}`}
                onClick={() => {
                  setSidebarTab('chat');
                  setUnreadChatCount(0);
                }}
              >
                <MessageSquare size={15} />
                <span>Chat</span>
              </button>
              <button
                type="button"
                className={`nexmeet-sidebar-tab ${sidebarTab === 'details' ? 'active' : ''}`}
                onClick={() => setSidebarTab('details')}
              >
                <Info size={15} />
                <span>Details</span>
              </button>
            </div>

            {sidebarTab === 'people' && (
              <>
                <div className="nexmeet-sidebar-quick-actions">
                  <button
                    type="button"
                    className={`nexmeet-quick-action-btn ${allMuted ? 'active' : ''}`}
                    onClick={handleMuteAll}
                  >
                    <VolumeX size={16} />
                    <span>{allMuted ? 'All muted' : 'Mute all'}</span>
                  </button>
                  <button
                    type="button"
                    className={`nexmeet-quick-action-btn ${showAddPeople ? 'active' : ''}`}
                    onClick={() => setShowAddPeople((prev) => !prev)}
                  >
                    <UserPlus size={16} />
                    <span>Add people</span>
                  </button>
                  <button
                    type="button"
                    className={`nexmeet-quick-action-btn ${hostControlsOn ? 'active' : ''}`}
                    onClick={() => setHostControlsOn((prev) => !prev)}
                  >
                    <SlidersHorizontal size={16} />
                    <span>Host controls</span>
                  </button>
                </div>

                <div className="nexmeet-sidebar-body">
                  {showAddPeople && (
                    <div className="nexmeet-add-people-panel">
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <input
                          type="text"
                          className="meetings-input"
                          style={{ height: '33px', fontSize: '12px', padding: '0 10px' }}
                          placeholder="Search employee name..."
                          value={addSearch}
                          onChange={(e) => setAddSearch(e.target.value)}
                        />
                        <select
                          className="meetings-select"
                          style={{ height: '33px', fontSize: '11.5px', padding: '0 8px' }}
                          value={addBranchId}
                          onChange={(e) => setAddBranchId(e.target.value)}
                        >
                          <option value="all">All Branches</option>
                          <option value="unassigned">Unassigned</option>
                          {branches.map((b) => (
                            <option key={b._id} value={b._id}>
                              {b.branchName}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="nexmeet-add-people-scroll">
                        {loadingBranchEmployees ? (
                          <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>
                            Loading branch employees...
                          </div>
                        ) : filteredAddEmployees.length === 0 ? (
                          <div style={{ padding: '12px', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>
                            No employees found in selected branch.
                          </div>
                        ) : (
                          filteredAddEmployees.map((emp, idx) => {
                            const empId = String(emp._id || emp.id);
                            const alreadyIn = existingIds.has(empId);
                            const empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || emp.email;
                            const pal = AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
                            return (
                              <button
                                key={empId}
                                type="button"
                                className="nexmeet-add-person-item"
                                disabled={alreadyIn}
                                onClick={() => handleInviteEmployee(emp)}
                              >
                                <UserAvatar
                                  src={emp.profileImage}
                                  name={empName}
                                  size={28}
                                  bg={pal.bg}
                                  color={pal.color}
                                />
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ fontSize: '12.5px', fontWeight: 600, color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {empName}
                                  </div>
                                  <div style={{ fontSize: '11px', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {emp.officialEmail || emp.email || 'Email not provided'}
                                  </div>
                                </div>
                                <span style={{ fontSize: '11px', fontWeight: 600, color: alreadyIn ? '#64748b' : '#166534' }}>
                                  {alreadyIn ? 'Added' : '+ Add'}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  )}

                  <div>
                    <div className="nexmeet-section-caption">
                      In Call ({1 + liveConnectedPeers.length})
                    </div>
                    <div className="nexmeet-roster-row">
                      <UserAvatar
                        user={currentUser}
                        name={currentUserName}
                        size={32}
                        bg="#166534"
                        color="#ffffff"
                      />
                      <div className="nexmeet-roster-info">
                        <div className="nexmeet-roster-name">{currentUserName} (You)</div>
                        <div className="nexmeet-roster-sub">
                          {String(meeting.host) === myUserId ? 'Meeting host' : (currentUser?.designation || 'Participant')}
                        </div>
                      </div>
                      <div className="nexmeet-roster-icons">
                        {handRaised && <Hand size={14} style={{ color: '#d97706' }} />}
                        {micOn ? <Mic size={15} style={{ color: '#166534' }} /> : <MicOff size={15} style={{ color: '#dc2626' }} />}
                      </div>
                    </div>

                    {liveConnectedPeers.map((peer, idx) => {
                      const pal = AVATAR_PALETTE[idx % AVATAR_PALETTE.length];
                      return (
                        <div key={peer.key} className="nexmeet-roster-row">
                          <UserAvatar
                            src={peer.profileImage}
                            name={peer.name}
                            size={32}
                            bg={pal.bg}
                            color={pal.color}
                          />
                          <div className="nexmeet-roster-info">
                            <div className="nexmeet-roster-name">{peer.name}</div>
                            <div className="nexmeet-roster-sub">
                              {[peer.role, peer.email].filter(Boolean).join(' · ')}
                            </div>
                          </div>
                          <div className="nexmeet-roster-icons">
                            {peer.handRaised && <Hand size={14} style={{ color: '#d97706' }} />}
                            {peer.micOn ? <Mic size={15} style={{ color: '#166534' }} /> : <MicOff size={15} style={{ color: '#64748b' }} />}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {waitingInvitedParticipants.length > 0 && (
                    <div>
                      <div className="nexmeet-section-caption">
                        Invited — Pending ({waitingInvitedParticipants.length})
                      </div>
                      {waitingInvitedParticipants.map((p, idx) => {
                        const pal = AVATAR_PALETTE[(idx + 2) % AVATAR_PALETTE.length];
                        return (
                          <div key={`inv-${p.id || idx}`} className="nexmeet-roster-row">
                            <UserAvatar
                              src={p.profileImage}
                              name={p.name}
                              size={32}
                              bg={pal.bg}
                              color={pal.color}
                            />
                            <div className="nexmeet-roster-info">
                              <div className="nexmeet-roster-name">{p.name}</div>
                              <div className="nexmeet-roster-sub">{p.email || p.role || 'Invited'}</div>
                            </div>
                            <span className={`meeting-attendee-status-pill ${p.status === 'joined' ? 'joined' : 'invited'}`} style={{ padding: '2px 8px', fontSize: '11px' }}>
                              {p.status === 'joined' ? 'Joined' : 'Invited'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}

            {sidebarTab === 'chat' && (
              <>
                <div className="nexmeet-sidebar-body">
                  <div className="nexmeet-chat-messages">
                    {chatMessages.length === 0 ? (
                      <div style={{ padding: '28px 12px', textAlign: 'center', fontSize: '12.5px', color: '#64748b' }}>
                        No in-call messages yet. Start the conversation below.
                      </div>
                    ) : (
                      chatMessages.map((msg) => (
                        <div key={msg.id} className={`nexmeet-chat-bubble ${msg.isMine ? 'mine' : ''}`}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#64748b', marginBottom: '3px' }}>
                            <strong style={{ color: '#0f172a' }}>{msg.sender}</strong>
                            <span>{msg.time}</span>
                          </div>
                          <div style={{ fontSize: '12.5px', color: '#1e293b', lineHeight: 1.45 }}>
                            {msg.text}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
                <form className="nexmeet-chat-form" onSubmit={handleSendChat}>
                  <input
                    type="text"
                    className="meetings-input"
                    style={{ height: '36px', fontSize: '12.5px', flex: 1 }}
                    placeholder="Send a message to everyone..."
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="meetings-btn-primary"
                    style={{ padding: '0 12px', height: '36px' }}
                    aria-label="Send message"
                  >
                    <Send size={14} />
                  </button>
                </form>
              </>
            )}

            {sidebarTab === 'details' && (
              <div className="nexmeet-sidebar-body">
                <div>
                  <div className="nexmeet-section-caption">Joining info</div>
                  <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#f8fafc', fontSize: '12.5px', color: '#334155', wordBreak: 'break-all' }}>
                    {meeting.meetingLink}
                  </div>
                  <button
                    type="button"
                    className="meetings-btn-secondary"
                    style={{ marginTop: '8px', width: '100%', justifyContent: 'center' }}
                    onClick={handleCopyInvite}
                  >
                    {copiedLink ? <Check size={14} style={{ color: '#166534' }} /> : <Copy size={14} />}
                    <span>{copiedLink ? 'Link copied to clipboard' : 'Copy joining info'}</span>
                  </button>
                </div>

                <div>
                  <div className="nexmeet-section-caption">Media Transport</div>
                  <div style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#ffffff', fontSize: '12px', color: '#475569', lineHeight: 1.5 }}>
                    {transportMode === 'livekit'
                      ? 'Connected via LiveKit WebRTC SFU (adaptive bitrate & multi-stream forwarding for 10–30+ employees).'
                      : 'Running WebRTC peer-to-peer fallback via Socket.IO signaling. Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET in Backend/.env to enable SFU scaling.'}
                  </div>
                </div>

                <div>
                  <div className="nexmeet-section-caption">Agenda &amp; Notes</div>
                  <div style={{ padding: '11px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#ffffff', fontSize: '12.5px', color: '#475569', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                    {meeting.agenda || 'No agenda notes recorded for this meeting.'}
                  </div>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom White Control Dock (Google Meet Inspired) */}
      <footer className="nexmeet-bottom-dock">
        <div className="nexmeet-dock-left">
          <ShieldCheck size={16} style={{ color: '#166534', flexShrink: 0 }} />
          <span className="nexmeet-dock-title">{meeting.title}</span>
        </div>

        <div className="nexmeet-dock-center">
          <button
            type="button"
            className={`nexmeet-ctrl-btn ${micOn ? 'active-state' : 'danger-state'}`}
            onClick={handleToggleMic}
            title={micOn ? 'Mute microphone' : 'Unmute microphone'}
          >
            {micOn ? <Mic size={18} /> : <MicOff size={18} />}
          </button>

          <button
            type="button"
            className="nexmeet-endcall-btn"
            onClick={handleLeaveCall}
            title="Leave call"
          >
            <PhoneOff size={18} />
          </button>

          <button
            type="button"
            className={`nexmeet-ctrl-btn ${camOn ? 'active-state' : 'danger-state'}`}
            onClick={handleToggleCam}
            title={camOn ? 'Turn off camera' : 'Turn on camera'}
          >
            {camOn ? <Video size={18} /> : <VideoOff size={18} />}
          </button>

          <button
            type="button"
            className={`nexmeet-ctrl-pill-btn ${handRaised ? 'active-state' : ''}`}
            onClick={handleToggleHand}
            title="Raise hand"
          >
            <Hand size={16} />
            <span>{handRaised ? 'Lower hand' : 'Raise hand'}</span>
          </button>

          <button
            type="button"
            className={`nexmeet-ctrl-pill-btn ${screenSharing ? 'active-state' : ''}`}
            onClick={handleToggleScreenShare}
            title="Share screen"
          >
            {screenSharing ? <MonitorOff size={16} /> : <MonitorUp size={16} />}
            <span>{screenSharing ? 'Stop sharing' : 'Present now'}</span>
          </button>
        </div>

        <div className="nexmeet-dock-right">
          <button
            type="button"
            className={`nexmeet-dock-icon-btn ${sidebarOpen && sidebarTab === 'people' ? 'active' : ''}`}
            onClick={() => openPanelTab('people')}
            title="Participants"
          >
            <Users size={18} />
            <span className="nexmeet-dock-badge">{1 + liveConnectedPeers.length}</span>
          </button>

          <button
            type="button"
            className={`nexmeet-dock-icon-btn ${sidebarOpen && sidebarTab === 'chat' ? 'active' : ''}`}
            onClick={() => openPanelTab('chat')}
            title="In-call messages"
          >
            <MessageSquare size={18} />
            {unreadChatCount > 0 && <span className="nexmeet-dock-badge">{unreadChatCount}</span>}
          </button>

          <button
            type="button"
            className={`nexmeet-dock-icon-btn ${sidebarOpen && sidebarTab === 'details' ? 'active' : ''}`}
            onClick={() => openPanelTab('details')}
            title="Meeting details"
          >
            <Info size={18} />
          </button>
        </div>
      </footer>
    </div>
  );
}

export default NexMeetRoom;
