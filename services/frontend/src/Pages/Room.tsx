import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Check, Globe, LogOut, Settings, Share, UserStar, WifiOff } from "lucide-react";
import PopUp from "../components/PopUp";
import Logo from "../components/Logo";
import Avatar from "../components/Avatar";
import Button from "../components/Button";
import IconButton from "../components/IconButton";
import Toast from "../components/Toast";
import { LoadingStatus, Skeleton } from "../components/Skeleton";
import { TextField } from "../components/TextField";
import RoomSidebar from "../rooms/RoomSidebar";
import InviteFriends from "../rooms/InviteFriends";
import RoomBrowser from "../rooms/RoomBrowser";
import { MAX_ROOM_NAME, roomNameLength, validRoomName } from "../rooms/roomName";
import { closeRoom, getRoom, inviteLinkFor, leaveRoom, listRoomViewers, openRoom, updateRoom } from "../data/rooms";
import type { RoomViewer } from "../data/rooms";
import { errorMessage } from "../api/client";
import type { Account, ChatMessage, Participant, Room as RoomRecord } from "../data/types";
import { useAccount } from "../auth/authContext";
import { useRoomChannel } from "../realtime/useRoomChannel";

// A room: the virtual browser on the left, chat and people on the right.
//
// The room is identified by the URL (/room/:roomId), so an invite link opens the
// same room for everyone instead of whatever the last hardcoded name happened to be.

/**
 * Loads the room, then hands it to the body below.
 *
 * The split matters: our role depends on who owns the room, and the live channel
 * seeds its state from that role on its very first render. Mounting the body
 * before the room has loaded would join us as a spectator and leave us there,
 * even in a room we host.
 */
export default function Room() {
  const { roomId = "" } = useParams();
  const navigate = useNavigate();
  const account = useAccount();

  /** The loaded room, tagged with the id it was loaded for. */
  const [loaded, setLoaded] = useState<{ roomId: string; room: RoomRecord; messages: ChatMessage[] } | { roomId: string; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    openRoom(roomId, account.id ?? "")
      .then((result) => {
        if (active) setLoaded({ roomId, ...result });
      })
      .catch((error) => {
        if (active) setLoaded({ roomId, error: errorMessage(error, "Could not connect to the room. Try again.") });
      });
    return () => {
      active = false;
    };
  }, [roomId, account.id]);

  // A result for a different id is a stale answer: the new one is still loading
  const current = loaded?.roomId === roomId ? loaded : null;

  if (current === null) {
    return (
      <div className="flex min-h-screen flex-col">
        <header className="flex h-16 shrink-0 items-center gap-4 border-b border-border px-4 md:px-6">
          <Logo to="/home" compact />
          <span className="hidden h-6 w-px shrink-0 bg-secondary/15 md:block" aria-hidden="true" />
          <Skeleton className="h-5 w-40" />
        </header>
        <LoadingStatus label="Opening the room" />
        <div className="flex flex-1 flex-col gap-4 p-4 md:p-6">
          <Skeleton className="h-10 w-48 rounded-t-xl" />
          <Skeleton className="min-h-96 flex-1 rounded-2xl" />
        </div>
      </div>
    );
  }

  if ("error" in current) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center px-6 text-center">
        <h1 className="text-[32px] font-normal tracking-[-0.02em] text-secondary">
          This room could not be <span className="accent-word">opened</span>
        </h1>
        <p className="mt-4 max-w-md text-muted-foreground">
          {current.error}
        </p>
        <Button onClick={() => navigate("/rooms")} className="mt-8">Browse rooms</Button>
      </main>
    );
  }

  return (
    <RoomView
      key={roomId}
      roomId={roomId}
      room={current.room}
      account={account}
      messages={current.messages}
      onRoomChange={(room) => setLoaded({ ...current, room })}
    />
  );
}

interface RoomViewProps {
  roomId: string;
  room: RoomRecord;
  account: Account;
  messages: ChatMessage[];
  onRoomChange: (room: RoomRecord) => void;
}

function RoomView({ roomId, room, account, messages, onRoomChange }: RoomViewProps) {
  const navigate = useNavigate();

  // Who we are inside this room. Whoever owns it is the host; everyone else
  // arrives as a spectator until the host grants control.
  const me: Participant = {
    userId: account.id,
    name: account.name,
    photo: account.photo,
    online: true,
    role: room.hostId === account.id ? "host" : "spectator",
  };

  const channel = useRoomChannel(roomId, me, messages, (event) => {
    if (event.kind === "member-kicked" && event.userId === account.id) {
      navigate("/rooms", { replace: true, state: { notice: "You were removed from the room." } });
    }
    if (event.kind === "room-closed") {
      navigate("/rooms", { replace: true, state: { notice: "The host closed this room." } });
    }
    if (event.kind === "host-changed" && event.userId === account.id) {
      window.location.reload();
    }
  });
  const { state } = channel;
  const isOwner = room.hostId === account.id;

  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toast, setToast] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [choosingHost, setChoosingHost] = useState(false);
  const [viewers, setViewers] = useState<RoomViewer[] | null>(null);
  const [viewersUnavailable, setViewersUnavailable] = useState(false);

  useEffect(() => {
    if (!confirmLeave || !isOwner) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refreshViewers() {
      try {
        const viewers = await listRoomViewers(roomId, controller.signal);
        if (!controller.signal.aborted) {
          setViewers(viewers);
          setViewersUnavailable(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setViewers(null);
          setViewersUnavailable(true);
        }
      }
      if (!controller.signal.aborted) timer = setTimeout(refreshViewers, 1500);
    }
    void refreshViewers();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [confirmLeave, isOwner, roomId]);

  const [showSettings, setShowSettings] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftLimit, setDraftLimit] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState("");

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const roomName = room.name;
  const participants = state.participants;

  async function openSettings() {
    try {
      const current = await getRoom(roomId);
      onRoomChange(current);
      setDraftName(current.name);
      setDraftLimit(current.maxMembers?.toString() ?? "");
      setSettingsError("");
      setShowSettings(true);
    } catch {
      setToast("Could not load room settings.");
    }
  }

  function closeSettings() {
    setShowSettings(false);
    setSettingsError("");
  }

  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const name = draftName.trim();
    if (!validRoomName(name)) {
      setSettingsError(`The room name needs ${roomNameLength}`);
      return;
    }
    const limit = draftLimit.trim();
    const maxMembers = limit ? Number(limit) : null;
    if (maxMembers !== null && (!/^\d+$/.test(limit) || maxMembers < 1 || maxMembers > 2147483647)) {
      setSettingsError("Enter a whole-number member limit of at least 1, or leave it blank.");
      return;
    }
    setSaving(true);
    try {
      const saved = await updateRoom(room.id, name, maxMembers);
      onRoomChange({ ...room, name: saved.name, maxMembers: saved.maxMembers });
      closeSettings();
      setToast("Room settings saved");
    } catch (error) {
      setSettingsError(errorMessage(error, "Could not save the settings. Try again."));
    } finally {
      setSaving(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(inviteLinkFor(roomId));
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setToast("Could not copy the invite link");
    }
  }

  function openLeavePopup() {
    setChoosingHost(false);
    setViewers(null);
    setViewersUnavailable(false);
    setLeaveError("");
    setConfirmLeave(true);
  }

  async function handleLeave(action: "leave" | "close", successorUserId?: string) {
    setLeaving(true);
    setLeaveError("");
    try {
      await (action === "close" ? closeRoom(roomId) : leaveRoom(roomId, successorUserId));
      navigate("/home");
    } catch (error) {
      setLeaveError(errorMessage(error, action === "close" ? "Could not close the room. Try again." : "Could not leave the room. Try again."));
      setLeaving(false);
    }
  }

  const connectionLost = state.status === "reconnecting" || state.status === "closed";

  return (
    <div className="flex min-h-screen flex-col lg:h-screen">
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 border-b border-border px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-4">
          <Logo to="/home" compact />
          <span className="hidden h-6 w-px shrink-0 bg-secondary/15 md:block" aria-hidden="true" />
          <h1 className="hidden truncate text-base font-medium text-secondary md:block">{roomName}</h1>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <div className="hidden items-center gap-2 lg:flex">
            <div className="flex -space-x-2">
              {participants.map((person) => (
                <Avatar
                  key={person.name}
                  src={person.photo}
                  name={person.name}
                  className="size-8 text-xs ring-2 ring-background"
                />
              ))}
            </div>
            <span className="text-sm tabular-nums text-muted-foreground">
              {participants.length} online
            </span>
          </div>
          <span className="hidden h-6 w-px shrink-0 bg-secondary/15 lg:block" aria-hidden="true" />

          <div className="flex items-center gap-1">
            {(isOwner || room.visibility === "public") && <InviteFriends roomId={roomId} />}
            {room.visibility === "public" && (
              <IconButton label={copied ? "Invite link copied" : "Copy invite link"} onClick={copyLink}>
                {copied ? (
                  <Check className="size-[18px] text-success" aria-hidden="true" />
                ) : (
                  <Share className="size-[18px]" aria-hidden="true" />
                )}
              </IconButton>
            )}
            <span className="sr-only" aria-live="polite">{copied ? "Invite link copied" : ""}</span>

            {isOwner && (
              <IconButton label="Room settings" onClick={openSettings}>
                <Settings className="size-[18px]" aria-hidden="true" />
              </IconButton>
            )}

            <IconButton label="Leave room" variant="danger" onClick={openLeavePopup}>
              <LogOut className="size-[18px]" aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      </header>

      <div className="grid flex-1 lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <main className="flex min-w-0 flex-col gap-4 p-4 md:p-6 lg:min-h-0">
          <section aria-labelledby="vbrowser-title" className="min-w-0 lg:@container-size lg:min-h-0 lg:flex-1">
            <div className="mx-auto w-full lg:max-w-[calc((100cqh-2.5rem)*16/9)]">
              <h2
                id="vbrowser-title"
                className="flex h-10 w-48 max-w-full shrink-0 items-center gap-2 rounded-t-xl bg-secondary px-4 text-sm font-medium text-white/80"
              >
                <Globe className="size-4 shrink-0 text-white/60" aria-hidden="true" />
                Virtual browser
              </h2>

              <RoomBrowser
                roomId={roomId}
                displayName={account.name}
                userId={account.id}
                isOwner={isOwner}
                browserStarted={Boolean(room.browserStarted || state.browserStarted)}
              />
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
            {connectionLost ? (
              <p role="status" className="flex items-center gap-2 text-destructive">
                <WifiOff className="size-4" aria-hidden="true" />
                {state.status === "reconnecting" ? "Reconnecting to the room…" : "Connection lost"}
              </p>
            ) : state.status === "open" ? (
              <p className="flex items-center gap-2 text-secondary">
                <span className="size-2 rounded-full bg-success" aria-hidden="true" />
                Room connected
              </p>
            ) : <p role="status" className="text-muted-foreground">Connecting to the room…</p>}

          </div>
        </main>

        <RoomSidebar channel={channel} roomId={roomId} accountId={account.id} isOwner={isOwner} />
      </div>

      <PopUp showPopUp={showSettings} closePopUp={closeSettings} title="Room settings">
        <form onSubmit={saveSettings} noValidate className="mt-6 flex flex-col gap-4">
          <TextField
            id="settings-room-name"
            label="Room name"
            maxLength={MAX_ROOM_NAME}
            value={draftName}
            onChange={setDraftName}
          />
          <TextField
            id="settings-room-limit"
            label="Member limit"
            type="text"
            inputMode="numeric"
            hint="Includes the host and offline members. Leave blank for unlimited."
            value={draftLimit}
            onChange={setDraftLimit}
          />
          {settingsError && (
            <p role="alert" className="text-[13px] text-destructive">{settingsError}</p>
          )}

          <Button type="submit" disabled={saving} className="mt-1">
            {saving ? "Saving…" : "Save"}
          </Button>
        </form>
      </PopUp>

      <PopUp
        showPopUp={confirmLeave}
        closePopUp={() => { if (!leaving) setConfirmLeave(false); }}
        title={choosingHost && !!viewers?.length ? "Choose the next host" : isOwner ? "Close or leave this room?" : "Leave this room?"}
      >
        {leaveError && <p role="alert" className="mt-2 text-destructive">{leaveError}</p>}
        {choosingHost && !!viewers?.length ? (
          <ul className="mt-4 divide-y divide-border">
            {viewers.map((viewer) => (
              <li key={viewer.userId} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate">{viewer.name}</span>
                <IconButton
                  label={`Make ${viewer.name} host and leave`}
                  disabled={leaving}
                  onClick={() => handleLeave("leave", viewer.userId)}
                >
                  <UserStar className="size-5" aria-hidden="true" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <>
            {isOwner && (
              <p className="mt-2 text-muted-foreground">
                {viewersUnavailable ? "Could not check who is watching." :
                  viewers === null ? "Checking who is watching…" :
                  viewers.length ? "Closing deletes the room and disconnects everyone." :
                  "Closing permanently deletes this room."}
              </p>
            )}
            <div className={isOwner && !!viewers?.length ? "mt-6 grid grid-cols-2 gap-3" : "mt-6 flex justify-end"}>
              {(!isOwner || !!viewers?.length) && (
                <Button variant={isOwner ? "outline" : "danger"} disabled={leaving} onClick={() => {
                  if (isOwner) setChoosingHost(true);
                  else void handleLeave("leave");
                }}>
                  Leave room
                </Button>
              )}
              {isOwner && (
                <Button variant="danger" disabled={leaving} onClick={() => handleLeave("close")}>
                  {viewers?.length ? "Close room" : "Close and delete room"}
                </Button>
              )}
            </div>
          </>
        )}
      </PopUp>

      {/* Our own confirmations and the room's notices share one toast */}
      <Toast
        message={channel.notice ?? toast}
        onDone={() => (channel.notice ? channel.clearNotice() : setToast(""))}
      />
    </div>
  );
}
