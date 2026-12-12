import { useEffect, useRef, useState } from "react";
import { RotateCw, SendHorizontal, Smile } from "lucide-react";
import PopUp from "../components/PopUp";
import Avatar from "../components/Avatar";
import Badge from "../components/Badge";
import IconButton from "../components/IconButton";
import StatusDot from "../components/StatusDot";
import { Tabs, TabPanel } from "../components/Tabs";
import RoomPermissions from "./RoomPermissions";
import { getRoom } from "../data/rooms";
import type { Room } from "../data/types";
import { ROOM_CHAT_MAX_LENGTH, ROOM_ROLE_LABEL, formatTime } from "../data/types";
import { samePerson } from "../realtime/roomReducer";
import type { RoomChannel } from "../realtime/useRoomChannel";


const EMOJIS = ["😂", "😍", "😮", "😢", "😡", "👍", "👏", "🔥", "🎉", "❤️", "🍿", "🎬"];

interface RoomSidebarProps {
  channel: RoomChannel;
  roomId: string;
  accountId?: string;
  isOwner: boolean;
}

export default function RoomSidebar({ channel, roomId, accountId, isOwner }: RoomSidebarProps) {
  const { state, typing } = channel;
  const [tab, setTab] = useState("chat");
  const [newMessage, setNewMessage] = useState("");
  const [profile, setProfile] = useState<string | null>(null);
  const [profileRoom, setProfileRoom] = useState<Room | null>(null);
  const [profileError, setProfileError] = useState(false);

  useEffect(() => {
    if (!profile) return;
    const controller = new AbortController();
    void getRoom(roomId, controller.signal).then((room) => {
      if (!controller.signal.aborted) setProfileRoom(room);
    }).catch(() => {
      if (!controller.signal.aborted) setProfileError(true);
    });
    return () => controller.abort();
  }, [profile, roomId]);

  const chatEndRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [state.messages, tab]);

  function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newMessage.trim()) return;
    channel.sendChat(newMessage);
    setNewMessage("");
  }

  const [showEmojis, setShowEmojis] = useState(false);
  const emojiPanelRef = useRef<HTMLDivElement>(null);

  function sendEmoji(emoji: string) {
    channel.sendChat(emoji);
    setShowEmojis(false);
  }

  useEffect(() => {
    if (!showEmojis) return;
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setShowEmojis(false);
    }
    function handleClickOutside(event: MouseEvent) {
      if (emojiPanelRef.current && !emojiPanelRef.current.contains(event.target as Node)) {
        setShowEmojis(false);
      }
    }
    document.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showEmojis]);

  const participants = state.participants;
  const profilePerson = profile ? participants.find((person) => (person.userId ?? person.name) === profile) : null;
  const profileMember = profileRoom?.members?.find((member) => member.userId === profilePerson?.userId);
  const myMember = profileRoom?.members?.find((member) => member.userId === accountId);
  const isRoomOwner = Boolean(isOwner && accountId && profileRoom?.hostId === accountId);
  const isModerator = myMember?.role === "MODERATOR";
  const canManage = Boolean(
    isRoomOwner && profileMember && profileMember.userId !== accountId && profileMember.role !== "OWNER",
  );
  const canKick = Boolean(
    profileMember &&
    profileMember.userId !== accountId &&
    (canManage || (isModerator && profileMember.role === "MEMBER")),
  );

  function openProfile(id: string) {
    setProfileRoom(null);
    setProfileError(false);
    setProfile(id);
  }



  return (
    <>
      <aside className="flex h-[32rem] flex-col border-t border-border bg-card lg:h-auto lg:min-h-0 lg:border-l lg:border-t-0">
        <Tabs
          idPrefix="room"
          value={tab}
          onChange={setTab}
          className="px-4"
          tabs={[
            { id: "chat", label: "Chat" },
            { id: "people", label: "People", count: participants.length },
          ]}
        />

        {tab === "chat" ? (
          <TabPanel idPrefix="room" id="chat" className="flex min-h-0 flex-1 flex-col">
            <ul className="flex-1 space-y-4 overflow-y-auto p-4">
              {state.messages.map((message) => {
                const author = participants.find((person) =>
                  samePerson(person, { userId: message.authorId, name: message.author }));
                const photo = author?.photo;
                const failed = message.status === "failed";
                return (
                  <li key={message.id} className="flex gap-3">
                    <Avatar src={photo} name={message.author} className="size-9 text-sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex h-5 items-center gap-2">
                        <span className="text-sm font-medium text-secondary">{message.author}</span>
                        {author?.role === "host" && <Badge>Host</Badge>}
                        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                          {formatTime(message.sentAt)}
                        </span>
                      </div>
                      <p
                        className={`mt-1 w-fit max-w-full break-words rounded-xl rounded-tl-[4px] px-3 py-2 text-sm ${
                          failed
                            ? "border border-destructive/40 bg-destructive/5 text-secondary"
                            : "bg-background text-secondary"
                        } ${message.status === "pending" ? "opacity-60" : ""}`}
                      >
                        {message.text}
                      </p>
                      {failed && (
                        <button
                          type="button"
                          onClick={() => channel.retryChat(message.id)}
                          className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-destructive underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <RotateCw className="size-3" aria-hidden="true" />
                          Not sent — try again
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
              <li ref={chatEndRef} aria-hidden="true" />
            </ul>

            <p aria-live="polite" className="h-5 px-4 text-xs text-muted-foreground">
              {typing.length === 1 && `${typing[0]} is typing…`}
              {typing.length === 2 && `${typing[0]} and ${typing[1]} are typing…`}
              {typing.length > 2 && "Several people are typing…"}
            </p>

            <form onSubmit={sendMessage} className="flex items-center gap-2 border-t border-border p-4">
              <div className="flex h-11 flex-1 items-center rounded-xl border border-input bg-background pr-2 transition-colors duration-150 focus-within:border-secondary/40 focus-within:ring-2 focus-within:ring-ring/20">
                <label htmlFor="chat-message" className="sr-only">Message</label>
                <input
                  id="chat-message"
                  type="text"
                  placeholder="Message"
                  maxLength={ROOM_CHAT_MAX_LENGTH}
                  value={newMessage}
                  onChange={(event) => {
                    setNewMessage(event.target.value);
                    channel.notifyTyping();
                  }}
                  className="h-full min-w-0 flex-1 bg-transparent px-3 text-sm text-secondary outline-none placeholder:text-muted-foreground/80"
                />
                <div ref={emojiPanelRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setShowEmojis(!showEmojis)}
                    aria-label="Send an emoji"
                    aria-expanded={showEmojis}
                    aria-controls="emoji-panel"
                    className={`flex size-8 items-center justify-center rounded-lg transition-colors duration-150 hover:text-secondary focus-visible:outline-2 focus-visible:outline-ring ${
                      showEmojis ? "text-secondary" : "text-muted-foreground"
                    }`}
                  >
                    <Smile className="size-[18px]" aria-hidden="true" />
                  </button>

                  {showEmojis && (
                    <div
                      id="emoji-panel"
                      role="group"
                      aria-label="Emojis"
                      className="animate-pop absolute bottom-full right-0 z-20 mb-3 grid w-60 grid-cols-6 gap-1 rounded-xl border border-border bg-card p-1.5 shadow-[0_8px_24px_rgb(13_36_52/10%)]"
                    >
                      {EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => sendEmoji(emoji)}
                          aria-label={`Send ${emoji}`}
                          className="flex size-9 items-center justify-center rounded-lg text-xl transition-colors duration-150 hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <IconButton type="submit" label="Send message" variant="solid" size="lg">
                <SendHorizontal className="size-[18px]" aria-hidden="true" />
              </IconButton>
            </form>
          </TabPanel>
        ) : (
          <TabPanel idPrefix="room" id="people" className="min-h-0 flex-1 overflow-y-auto p-4">
            <ul className="space-y-0.5">
              {participants.map((person) => (
                <li key={person.userId ?? person.name} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openProfile(person.userId ?? person.name)}
                    aria-label={`View ${person.name}'s profile`}
                    className="flex h-12 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 text-left transition-colors duration-150 hover:bg-background focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Avatar src={person.photo} name={person.name} className="size-9 text-sm" />
                    <span className="min-w-0 truncate text-sm font-medium text-secondary">{person.name}</span>
                    {person.role !== "spectator" && (
                      <Badge tone={person.role === "host" ? "secondary" : "primary"}>
                        {ROOM_ROLE_LABEL[person.role]}
                      </Badge>
                    )}
                    <span className="ml-auto">
                      <StatusDot online={person.online} showText={false} />
                    </span>
                  </button>

                </li>
              ))}
            </ul>
          </TabPanel>
        )}
      </aside>

      <PopUp showPopUp={profilePerson != null} closePopUp={() => setProfile(null)} title="Profile">
        {profilePerson && (
          <div className="mt-5 flex flex-col items-center gap-2 text-center">
            <Avatar src={profilePerson.photo} name={profilePerson.name} className="size-24 text-3xl" />
            <p className="mt-2 flex items-center gap-2 text-xl font-medium text-secondary">
              {profilePerson.name}
              <Badge tone={profilePerson.role === "controller" ? "primary" : "secondary"}>
                {ROOM_ROLE_LABEL[profilePerson.role]}
              </Badge>
            </p>
            {profileMember?.username && <p className="text-sm text-muted-foreground">@{profileMember.username}</p>}
            {profileMember?.role === "MODERATOR" && <Badge>Moderator</Badge>}
            <StatusDot online={profilePerson.online} />
          </div>
        )}
        {profilePerson && profileError && <p role="alert" className="mt-4 text-sm text-destructive">Could not load this member’s room details.</p>}
        {(canManage || canKick) && profileMember && accountId && (
          <RoomPermissions
            key={profileMember.userId}
            roomId={roomId}
            hostId={accountId}
            member={profileMember}
            controlling={profilePerson?.role === "controller"}
            canManage={canManage}
            canKick={canKick}
            onRoleChange={(role) => setProfileRoom((room) => room ? {
              ...room,
              members: room.members?.map((member) => member.userId === profileMember.userId ? { ...member, role } : member),
            } : null)}
            onKick={() => setProfile(null)}
          />
        )}
      </PopUp>
    </>
  );
}
