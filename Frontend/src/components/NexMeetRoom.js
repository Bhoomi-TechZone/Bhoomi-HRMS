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
  Loader2,
  UserCheck,
  UserX,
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
    el.autoplay = true;
    el.playsInline = true;
    el.muted = muted;
    track.attach(el);
    if (typeof el.play === 'function') {
      el.play().catch(() => {});
    }
    return () => {
      try {
        track.detach(el);
      } catch {
        // Ignore cleanup errors if element already unmounted
      }
    };
  }, [track, muted]);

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
    if (stream && typeof el.play === 'function') {
      el.play().catch(() => {});
    }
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
  initialAdmissionStatus = 'admitted',
  branches = [],
  resolveParticipantProfile,
  onAddParticipants,
  onSendMessage,
  onMeetingSync,
  onLeave,
}) {
  const { socket } = useAuth();
  const [admissionStatus, setAdmissionStatus] = useState(initialAdmissionStatus); // admitted | waiting | rejected
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [handRaised, setHandRaised] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [allMuted, setAllMuted] = useState(false);
  const [hostControlsOn, setHostControlsOn] = useState(true);
  const [mediaNotice, setMediaNotice] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [admittingUserId, setAdmittingUserId] = useState('');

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
  const onLeaveRef = useRef(onLeave);
  const camOnRef = useRef(camOn);
  const micOnRef = useRef(micOn);

  useEffect(() => {
    setAdmissionStatus(initialAdmissionStatus);
  }, [initialAdmissionStatus, meeting?.id]);

  useEffect(() => {
    sidebarOpenRef.current = sidebarOpen;
    sidebarTabRef.current = sidebarTab;
  }, [sidebarOpen, sidebarTab]);

  useEffect(() => {
    onLeaveRef.current = onLeave;
  }, [onLeave]);

  useEffect(() => {
    camOnRef.current = camOn;
    micOnRef.current = micOn;
  }, [camOn, micOn]);

  const currentUserName = useMemo(() => {
    const full = `${currentUser?.firstName || ''} ${currentUser?.lastName || ''}`.trim();
    return full || currentUser?.email || 'You';
  }, [currentUser]);

  const myUserId = useMemo(
    () => String(currentUser?._id || currentUser?.id || ''),
    [currentUser]
  );

  const isHost = useMemo(
    () => Boolean(myUserId && String(meeting?.host || '') === myUserId),
    [meeting?.host, myUserId]
  );

  const canEndForAll = isHost;

  // Bind local preview video whenever camOn turns true or view transitions from Waiting -> Admitted
  useEffect(() => {
    if (camOn && localStreamRef.current && localVideoRef.current && !localLivekitVideoTrack) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play?.().catch(() => {});
    }
  }, [camOn, admissionStatus, localLivekitVideoTrack, screenSharing]);

  useEffect(() => {
    if (screenSharing && screenStreamRef.current && screenVideoRef.current && !localLivekitScreenTrack) {
      screenVideoRef.current.srcObject = screenStreamRef.current;
      screenVideoRef.current.play?.().catch(() => {});
    }
  }, [screenSharing, localLivekitScreenTrack]);

  // Call duration timer (starts once admitted into meeting)
  useEffect(() => {
    if (admissionStatus !== 'admitted') return undefined;
    const id = setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
    return () => clearInterval(id);
  }, [admissionStatus]);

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

  // Waiting Room listener + polling until Host admits or declines
  useEffect(() => {
    if (admissionStatus !== 'waiting' || !meeting?.id) return undefined;
    let cancelled = false;

    const completeAdmission = async () => {
      if (cancelled) return;
      try {
        const res = await api.post(`/meetings/${meeting.id}/join`);
        if (cancelled) return;
        const updated = res?.data?.meeting;
        if (updated) onMeetingSync?.(updated);
        if (res?.data?.admissionStatus === 'admitted') {
          setAdmissionStatus('admitted');
        }
      } catch (err) {
        if (err?.response?.status === 410 && !cancelled) {
          stopAllMedia();
          onLeaveRef.current?.(false);
        }
      }
    };

    const handleAdmitted = ({ meetingId }) => {
      if (meetingId === meeting.id) completeAdmission();
    };

    const handleDenied = ({ meetingId }) => {
      if (meetingId === meeting.id && !cancelled) {
        setAdmissionStatus('rejected');
      }
    };

    const handleEndedWhileWaiting = ({ meetingId }) => {
      if (meetingId === meeting.id && !cancelled) {
        stopAllMedia();
        onLeaveRef.current?.(false);
      }
    };

    if (socket) {
      socket.on('meeting:admission-granted', handleAdmitted);
      socket.on('meeting:admission-denied', handleDenied);
      socket.on('meeting:ended', handleEndedWhileWaiting);
    }

    const pollTimer = setInterval(async () => {
      if (cancelled) return;
      try {
        const res = await api.get(`/meetings/${meeting.id}/lobby-status`);
        const next = res?.data?.admissionStatus;
        if (next === 'admitted') {
          await completeAdmission();
        } else if (next === 'rejected') {
          setAdmissionStatus('rejected');
        } else if (next === 'expired') {
          stopAllMedia();
          onLeaveRef.current?.(false);
        }
      } catch {
        // Ignore transient poll error
      }
    }, 3500);

    return () => {
      cancelled = true;
      clearInterval(pollTimer);
      if (socket) {
        socket.off('meeting:admission-granted', handleAdmitted);
        socket.off('meeting:admission-denied', handleDenied);
        socket.off('meeting:ended', handleEndedWhileWaiting);
      }
    };
  }, [admissionStatus, meeting?.id, socket, onMeetingSync, stopAllMedia]);

  // Snapshot LiveKit remote & local track states cleanly into React state
  const syncLivekitState = useCallback((room) => {
    if (!room) return;
    const remotes = Array.from(room.remoteParticipants.values()).map((rp) => {
      const meta = safeParseMetadata(rp.metadata);
      const camPub = rp.getTrackPublication(Track.Source.Camera);
      const micPub = rp.getTrackPublication(Track.Source.Microphone);
      const screenPub = rp.getTrackPublication(Track.Source.ScreenShare);

      const camVideoTrack = camPub?.videoTrack || (camPub?.track?.kind === 'video' ? camPub.track : null);
      const micAudioTrack = micPub?.audioTrack || (micPub?.track?.kind === 'audio' ? micPub.track : null);
      const screenVideoTrack = screenPub?.videoTrack || (screenPub?.track?.kind === 'video' ? screenPub.track : null);

      return {
        identity: rp.identity,
        name: meta.name || rp.name || 'Employee',
        role: meta.role || 'Employee',
        email: meta.email || '',
        profileImage: meta.profileImage || '',
        camTrack: camVideoTrack && !camPub?.isMuted ? camVideoTrack : null,
        micTrack: micAudioTrack || null,
        screenTrack: screenVideoTrack || null,
        micOn: Boolean(micPub && !micPub.isMuted),
        camOn: Boolean(camVideoTrack && !camPub?.isMuted),
      };
    });
    setLivekitParticipants(remotes);

    const localCamPub = room.localParticipant?.getTrackPublication(Track.Source.Camera);
    const localScreenPub = room.localParticipant?.getTrackPublication(Track.Source.ScreenShare);
    const localCamTrack = localCamPub?.videoTrack || (localCamPub?.track?.kind === 'video' ? localCamPub.track : null);
    const localScreenTrack = localScreenPub?.videoTrack || (localScreenPub?.track?.kind === 'video' ? localScreenPub.track : null);
    setLocalLivekitVideoTrack(localCamTrack && !localCamPub?.isMuted ? localCamTrack : null);
    setLocalLivekitScreenTrack(localScreenTrack || null);
  }, []);

  // Renegotiate an RTCPeerConnection cleanly whenever local tracks are added or removed
  const renegotiatePeer = useCallback(async (targetSocketId, pc) => {
    if (!socket || !meeting?.id || !targetSocketId || !pc) return;
    if (pc.signalingState !== 'stable') return;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit('meeting:signal', {
        meetingId: meeting.id,
        targetSocketId,
        signal: { type: 'offer', sdp: pc.localDescription },
      });
    } catch {
      // Ignore transient renegotiation failure
    }
  }, [socket, meeting?.id]);

  // Create RTCPeerConnection helper for P2P fallback mode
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
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((track) => {
        pc.addTrack(track, screenStreamRef.current);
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
      const stream = event.streams?.[0] || new MediaStream([event.track]);
      setRemoteStreamsBySocket((prev) => {
        const current = Array.isArray(prev[targetSocketId]) ? prev[targetSocketId] : [];
        const exists = current.some((s) => s.id === stream.id);
        const nextList = exists ? [...current] : [...current, stream];
        return { ...prev, [targetSocketId]: nextList };
      });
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
      renegotiatePeer(targetSocketId, pc);
    }

    return pc;
  }, [socket, meeting?.id, renegotiatePeer]);

  // Connect to LiveKit SFU + Socket.IO room once admitted
  useEffect(() => {
    if (admissionStatus !== 'admitted' || !meeting?.id) return undefined;
    let cancelled = false;
    const meetingId = meeting.id;

    if (socket) {
      socket.emit('meeting:join-room', {
        meetingId,
        micOn: micOnRef.current,
        camOn: camOnRef.current,
        handRaised: false,
      });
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
            .on(RoomEvent.TrackPublished, refresh)
            .on(RoomEvent.TrackUnpublished, refresh)
            .on(RoomEvent.TrackSubscribed, refresh)
            .on(RoomEvent.TrackUnsubscribed, refresh)
            .on(RoomEvent.TrackSubscriptionStatusChanged, refresh)
            .on(RoomEvent.TrackMuted, refresh)
            .on(RoomEvent.TrackUnmuted, refresh)
            .on(RoomEvent.LocalTrackPublished, refresh)
            .on(RoomEvent.LocalTrackUnpublished, refresh)
            .on(RoomEvent.ConnectionStateChanged, refresh)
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

          // Stop pre-join local stream tracks before handing off camera/mic publishing to LiveKit
          if (localStreamRef.current) {
            localStreamRef.current.getTracks().forEach((t) => t.stop());
            localStreamRef.current = null;
          }
          if (camOnRef.current) {
            await room.localParticipant.setCameraEnabled(true).catch(() => setCamOn(false));
          }
          if (micOnRef.current) {
            await room.localParticipant.setMicrophoneEnabled(true).catch(() => setMicOn(false));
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
        if (err?.response?.status === 403 && err?.response?.data?.waitingForHost) {
          setAdmissionStatus('waiting');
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
  }, [admissionStatus, meeting?.id, socket, syncLivekitState, stopAllMedia]);

  // Socket.IO room event listeners (live peer state, P2P fallback signaling, chat push, mute-all)
  useEffect(() => {
    if (admissionStatus !== 'admitted' || !socket || !meeting?.id) return undefined;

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
          // Handle polite glare cleanly if both peers offered concurrently
          if (pc.signalingState !== 'stable') {
            await Promise.all([
              pc.setLocalDescription({ type: 'rollback' }).catch(() => {}),
              pc.setRemoteDescription(new RTCSessionDescription(signal.sdp)),
            ]);
          } else {
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          socket.emit('meeting:signal', {
            meetingId: meeting.id,
            targetSocketId: fromSocketId,
            signal: { type: 'answer', sdp: pc.localDescription },
          });
        } else if (signal.type === 'answer' && signal.sdp) {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          }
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

    const handleLobbyUpdated = ({ meetingId, waitingUsers, meeting: updated }) => {
      if (meetingId !== meeting.id) return;
      if (updated?.id === meeting.id) {
        onMeetingSync?.(updated);
      } else if (Array.isArray(waitingUsers)) {
        onMeetingSync?.({ ...meeting, waitingUsers });
      }
    };

    const handleMeetingEnded = ({ meetingId }) => {
      if (meetingId === meeting.id) {
        stopAllMedia();
        onLeaveRef.current?.(false);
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
    socket.on('meeting:lobby-updated', handleLobbyUpdated);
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
      socket.off('meeting:lobby-updated', handleLobbyUpdated);
      socket.off('meeting:ended', handleMeetingEnded);
    };
  }, [admissionStatus, socket, meeting, myUserId, createPeerConnection, onMeetingSync, stopAllMedia]);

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
    if (admissionStatus === 'admitted' && socket && meeting?.id) {
      socket.emit('meeting:state-update', { meetingId: meeting.id, ...patch });
    }
  }, [admissionStatus, socket, meeting?.id]);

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
      peerConnectionsRef.current.forEach((pc, sid) => {
        let removed = false;
        pc.getSenders().forEach((sender) => {
          if (sender.track && sender.track.kind === 'video') {
            const isScreen = screenStreamRef.current?.getVideoTracks().some((st) => st.id === sender.track.id);
            if (!isScreen) {
              pc.removeTrack(sender);
              removed = true;
            }
          }
        });
        if (removed) renegotiatePeer(sid, pc);
      });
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
      const videoTrack = localStreamRef.current.getVideoTracks()[0];
      if (videoTrack) {
        peerConnectionsRef.current.forEach((pc, sid) => {
          const sender = pc.getSenders().find((s) => (
            s.track?.kind === 'video'
            && !screenStreamRef.current?.getVideoTracks().some((st) => st.id === s.track?.id)
          ));
          if (sender) {
            sender.replaceTrack(videoTrack).catch(() => {});
          } else {
            pc.addTrack(videoTrack, localStreamRef.current);
            renegotiatePeer(sid, pc);
          }
        });
      }
      setCamOn(true);
      emitLocalState({ camOn: true });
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
      peerConnectionsRef.current.forEach((pc, sid) => {
        let removed = false;
        pc.getSenders().forEach((sender) => {
          if (sender.track?.kind === 'audio') {
            pc.removeTrack(sender);
            removed = true;
          }
        });
        if (removed) renegotiatePeer(sid, pc);
      });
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
      const audioTrack = localStreamRef.current.getAudioTracks()[0];
      if (audioTrack) {
        peerConnectionsRef.current.forEach((pc, sid) => {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'audio');
          if (sender) {
            sender.replaceTrack(audioTrack).catch(() => {});
          } else {
            pc.addTrack(audioTrack, localStreamRef.current);
            renegotiatePeer(sid, pc);
          }
        });
      }
      setMicOn(true);
      emitLocalState({ micOn: true });
    } catch {
      setMediaNotice('Microphone permission blocked or no microphone detected.');
      setMicOn(false);
    }
  };

  const stopP2PScreenShare = useCallback(() => {
    const oldTracks = screenStreamRef.current?.getTracks() || [];
    const oldIds = new Set(oldTracks.map((t) => t.id));
    oldTracks.forEach((t) => t.stop());
    screenStreamRef.current = null;
    peerConnectionsRef.current.forEach((pc, sid) => {
      let removed = false;
      pc.getSenders().forEach((sender) => {
        if (sender.track && oldIds.has(sender.track.id)) {
          pc.removeTrack(sender);
          removed = true;
        }
      });
      if (removed) renegotiatePeer(sid, pc);
    });
    setScreenSharing(false);
    emitLocalState({ screenSharing: false, screenStreamId: '' });
  }, [emitLocalState, renegotiatePeer]);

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
      stopP2PScreenShare();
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
          stopP2PScreenShare();
        };
        peerConnectionsRef.current.forEach((pc, sid) => {
          pc.addTrack(videoTrack, stream);
          renegotiatePeer(sid, pc);
        });
      }
      setScreenSharing(true);
      emitLocalState({ screenSharing: true, screenStreamId: stream.id });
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

  const handleAdmitParticipant = async (userId, admitAll = false) => {
    if (!meeting?.id) return;
    setAdmittingUserId(admitAll ? 'all' : userId);
    try {
      const res = await api.post(`/meetings/${meeting.id}/admit`, admitAll ? { admitAll: true } : { userId });
      if (res?.data?.meeting) {
        onMeetingSync?.(res.data.meeting);
      }
    } catch (err) {
      setMediaNotice(err?.response?.data?.message || 'Unable to admit participant.');
    } finally {
      setAdmittingUserId('');
    }
  };

  const handleRejectParticipant = async (userId) => {
    if (!meeting?.id || !userId) return;
    setAdmittingUserId(userId);
    try {
      const res = await api.post(`/meetings/${meeting.id}/reject`, { userId });
      if (res?.data?.meeting) {
        onMeetingSync?.(res.data.meeting);
      }
    } catch (err) {
      setMediaNotice(err?.response?.data?.message || 'Unable to decline participant.');
    } finally {
      setAdmittingUserId('');
    }
  };

  const handleLeaveCall = (endForAll = false) => {
    if (admissionStatus === 'admitted' && socket && meeting?.id) {
      socket.emit('meeting:leave-room', { meetingId: meeting.id });
    }
    stopAllMedia();
    onLeave?.(Boolean(endForAll));
  };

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

  const waitingLobbyUsers = useMemo(
    () => (Array.isArray(meeting?.waitingUsers) ? meeting.waitingUsers : []),
    [meeting?.waitingUsers]
  );

  const handStateByUserId = useMemo(() => {
    const map = new Map();
    socketPeers.forEach((sp) => {
      if (sp.userId) map.set(String(sp.userId), sp);
    });
    return map;
  }, [socketPeers]);

  // Unified list of live remote peers currently connected in room (either LiveKit SFU or Socket.IO P2P)
  const liveConnectedPeers = useMemo(() => {
    if (transportMode === 'livekit') {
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
          p2pCamStream: null,
          p2pAudioStream: null,
          p2pScreenStream: null,
        };
      });
    }

    return socketPeers
      .filter((sp) => String(sp.userId) !== myUserId)
      .map((sp) => {
        const streams = Array.isArray(remoteStreamsBySocket[sp.socketId]) ? remoteStreamsBySocket[sp.socketId] : [];
        const p2pScreenStream = sp.screenSharing && sp.screenStreamId
          ? streams.find((s) => s.id === sp.screenStreamId) || null
          : null;
        const p2pCamStream = streams.find((s) => (
          s.id !== sp.screenStreamId && s.getVideoTracks().some((t) => t.readyState === 'live')
        )) || null;
        const p2pAudioStream = streams.find((s) => s.getAudioTracks().some((t) => t.readyState === 'live')) || null;

        return {
          key: sp.socketId,
          userId: sp.userId,
          name: sp.name,
          role: sp.role,
          email: sp.email,
          profileImage: sp.profileImage,
          micOn: Boolean(sp.micOn),
          camOn: Boolean(sp.camOn && p2pCamStream),
          handRaised: Boolean(sp.handRaised),
          isSpeaking: false,
          livekitCamTrack: null,
          livekitMicTrack: null,
          livekitScreenTrack: null,
          p2pCamStream,
          p2pAudioStream,
          p2pScreenStream,
        };
      });
  }, [transportMode, livekitParticipants, socketPeers, handStateByUserId, activeSpeakerIds, remoteStreamsBySocket, myUserId]);

  const connectedUserIdSet = useMemo(
    () => new Set([myUserId, ...liveConnectedPeers.map((p) => String(p.userId))].filter(Boolean)),
    [myUserId, liveConnectedPeers]
  );

  const remoteScreenShare = useMemo(
    () => liveConnectedPeers.find((p) => p.livekitScreenTrack || p.p2pScreenStream),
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

  // Waiting / Declined Lobby Screen for non-host participants until Host admits them
  if (admissionStatus !== 'admitted') {
    const isRejected = admissionStatus === 'rejected';
    return (
      <div className="nexmeet-room-overlay" role="dialog" aria-label={`Waiting room for ${meeting.title}`}>
        <header className="nexmeet-room-topbar">
          <div className="nexmeet-room-brand-left">
            <div className="nexmeet-room-logo">
              <Video size={18} strokeWidth={2} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="nexmeet-room-heading">{meeting.title}</div>
              <div className="nexmeet-room-submeta">
                <span>Host: {meeting.hostName}</span>
                <span>·</span>
                <span>NexMeet Lobby</span>
              </div>
            </div>
          </div>

          <button type="button" className="nexmeet-top-leave-btn" onClick={() => handleLeaveCall(false)}>
            <PhoneOff size={14} />
            <span>Leave Lobby</span>
          </button>
        </header>

        <div className="nexmeet-waiting-stage">
          <div className="nexmeet-waiting-card">
            <div className="nexmeet-waiting-preview">
              {camOn ? (
                <video ref={localVideoRef} autoPlay playsInline muted className="nexmeet-tile-video" />
              ) : (
                <div className="nexmeet-tile-center">
                  <UserAvatar
                    user={currentUser}
                    name={currentUserName}
                    size={86}
                    bg="#166534"
                    color="#ffffff"
                  />
                  <span className="nexmeet-tile-role">{currentUserName}</span>
                </div>
              )}

              {!isRejected && (
                <div className="nexmeet-waiting-controls">
                  <button
                    type="button"
                    className={`nexmeet-ctrl-btn ${micOn ? 'active-state' : 'danger-state'}`}
                    onClick={handleToggleMic}
                    title={micOn ? 'Mute microphone' : 'Unmute microphone'}
                  >
                    {micOn ? <Mic size={17} /> : <MicOff size={17} />}
                  </button>
                  <button
                    type="button"
                    className={`nexmeet-ctrl-btn ${camOn ? 'active-state' : 'danger-state'}`}
                    onClick={handleToggleCam}
                    title={camOn ? 'Turn off camera' : 'Turn on camera'}
                  >
                    {camOn ? <Video size={17} /> : <VideoOff size={17} />}
                  </button>
                </div>
              )}
            </div>

            <div className="nexmeet-waiting-info">
              <div className={`nexmeet-waiting-status-pill ${isRejected ? 'rejected' : ''}`}>
                {isRejected ? <UserX size={15} /> : <Loader2 size={15} className="meetings-btn-spin" />}
                <span>{isRejected ? 'Request Declined' : 'Waiting for Host Approval'}</span>
              </div>

              <div>
                <h2 style={{ margin: 0, fontSize: '21px', fontWeight: 700, color: '#0f172a', lineHeight: 1.3 }}>
                  {isRejected
                    ? 'You were not admitted to this meeting'
                    : 'Asking to join this NexMeet call...'}
                </h2>
                <p style={{ margin: '8px 0 0', fontSize: '13.5px', color: '#475569', lineHeight: 1.6 }}>
                  {isRejected
                    ? `The host (${meeting.hostName}) declined this join request. Contact the organizer if you need access.`
                    : `Please wait while ${meeting.hostName} reviews your request. You will enter the call automatically as soon as you are admitted.`}
                </p>
              </div>

              {mediaNotice && (
                <div className="nexmeet-media-notice">
                  <span>{mediaNotice}</span>
                </div>
              )}

              <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  className="meetings-btn-secondary"
                  onClick={() => handleLeaveCall(false)}
                >
                  <PhoneOff size={14} style={{ color: '#dc2626' }} />
                  <span>{isRejected ? 'Back to Meetings' : 'Cancel & Leave'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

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
          {/* Host Approval Floating Banner when attendees are waiting in lobby */}
          {isHost && waitingLobbyUsers.length > 0 && (
            <div className="nexmeet-lobby-banner">
              <div className="nexmeet-lobby-banner-left">
                <UserAvatar
                  src={waitingLobbyUsers[0].profileImage}
                  name={waitingLobbyUsers[0].name}
                  size={34}
                  bg="#fef3c7"
                  color="#b45309"
                />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#0f172a' }}>
                    {waitingLobbyUsers.length === 1
                      ? `${waitingLobbyUsers[0].name} wants to join this meeting`
                      : `${waitingLobbyUsers[0].name} and ${waitingLobbyUsers.length - 1} more waiting to join`}
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748b' }}>
                    {[waitingLobbyUsers[0].role, waitingLobbyUsers[0].email].filter(Boolean).join(' · ') || 'Waiting in lobby'}
                  </div>
                </div>
              </div>

              <div className="nexmeet-lobby-banner-actions">
                {waitingLobbyUsers.length > 1 && (
                  <button
                    type="button"
                    className="nexmeet-admit-btn"
                    disabled={Boolean(admittingUserId)}
                    onClick={() => handleAdmitParticipant(null, true)}
                  >
                    Admit All ({waitingLobbyUsers.length})
                  </button>
                )}
                <button
                  type="button"
                  className="nexmeet-deny-btn"
                  disabled={admittingUserId === waitingLobbyUsers[0].user}
                  onClick={() => handleRejectParticipant(waitingLobbyUsers[0].user)}
                >
                  Decline
                </button>
                <button
                  type="button"
                  className="nexmeet-admit-btn"
                  disabled={admittingUserId === waitingLobbyUsers[0].user}
                  onClick={() => handleAdmitParticipant(waitingLobbyUsers[0].user)}
                >
                  {admittingUserId === waitingLobbyUsers[0].user ? 'Admitting...' : 'Admit'}
                </button>
              </div>
            </div>
          )}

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
              ) : remoteScreenShare?.p2pScreenStream ? (
                <StreamMediaElement stream={remoteScreenShare.p2pScreenStream} muted className="nexmeet-screenshare-video" />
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
              return (
                <div key={peer.key} className={`nexmeet-tile${peer.isSpeaking ? ' speaking' : ''}`}>
                  {peer.livekitMicTrack && (
                    <LiveKitMediaElement track={peer.livekitMicTrack} isAudio />
                  )}
                  {peer.p2pAudioStream && !peer.livekitMicTrack && (
                    <StreamMediaElement stream={peer.p2pAudioStream} isAudio />
                  )}

                  {peer.livekitCamTrack ? (
                    <LiveKitMediaElement
                      track={peer.livekitCamTrack}
                      muted
                      className="nexmeet-tile-video remote"
                    />
                  ) : peer.p2pCamStream ? (
                    <StreamMediaElement
                      stream={peer.p2pCamStream}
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
                  {/* Host Waiting Room Approvals inside People sidebar */}
                  {isHost && waitingLobbyUsers.length > 0 && (
                    <div>
                      <div className="nexmeet-section-caption" style={{ color: '#b45309' }}>
                        Waiting for Approval ({waitingLobbyUsers.length})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        {waitingLobbyUsers.map((w, idx) => (
                          <div key={w.user || idx} className="nexmeet-lobby-card-row">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                              <UserAvatar
                                src={w.profileImage}
                                name={w.name}
                                size={30}
                                bg="#fef3c7"
                                color="#b45309"
                              />
                              <div style={{ minWidth: 0 }}>
                                <div className="nexmeet-roster-name">{w.name}</div>
                                <div className="nexmeet-roster-sub">{w.email || w.role || 'Waiting'}</div>
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                              <button
                                type="button"
                                className="nexmeet-deny-btn"
                                style={{ padding: '4px 8px' }}
                                title="Decline"
                                disabled={admittingUserId === w.user}
                                onClick={() => handleRejectParticipant(w.user)}
                              >
                                <UserX size={13} />
                              </button>
                              <button
                                type="button"
                                className="nexmeet-admit-btn"
                                style={{ padding: '4px 9px' }}
                                title="Admit"
                                disabled={admittingUserId === w.user}
                                onClick={() => handleAdmitParticipant(w.user)}
                              >
                                <UserCheck size={13} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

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
                          {isHost ? 'Meeting host' : (currentUser?.designation || 'Participant')}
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
            onClick={() => handleLeaveCall(false)}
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
