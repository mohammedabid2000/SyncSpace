import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { ArrowLeft, RotateCw, SendHorizontal } from "lucide-react";
import AppNav from "../components/AppNav";
import Avatar from "../components/Avatar";
import Button from "../components/Button";
import Card from "../components/Card";
import IconButton from "../components/IconButton";
import StatusDot from "../components/StatusDot";
import { errorMessage } from "../api/client";
import { useSocial } from "../social/socialContext";
import {
  DIRECT_MESSAGE_MAX_LENGTH,
  listConversations,
  mergeMessages,
  readThread,
  sendDirectMessage,
} from "../social/directMessagesApi";
import type { Conversation, DirectMessage, DmUser } from "../social/directMessagesApi";
import {
  applyEventToConversations,
  applyEventToMessages,
  useDirectMessageSocket,
} from "../social/directMessageSocket";
import type { DirectMessageEvent } from "../social/directMessageSocket";

interface ThreadState {
  username: string;
  user?: DmUser;
  messages: DirectMessage[];
  hasMore: boolean;
  error: string;
}

function formatWhen(ms: number) {
  const date = new Date(ms);
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}

export default function Messages() {
  const { friends } = useSocial();
  const [params, setParams] = useSearchParams();
  const selected = params.get("with");

  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listConversations(controller.signal).then((list) => {
      if (controller.signal.aborted) return;
      setConversations(list);
      setListError("");
    }).catch((error) => {
      if (!controller.signal.aborted) setListError(errorMessage(error, "Could not load your conversations."));
    });
    return () => controller.abort();
  }, [listAttempt]);

  const [thread, setThread] = useState<ThreadState | null>(null);
  const [threadAttempt, setThreadAttempt] = useState(0);
  const current = thread?.username === selected ? thread : null;

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    readThread(selected, { signal: controller.signal }).then((page) => {
      setThread((previous) => previous?.username === selected && previous.user
        ? { ...previous, user: page.user, messages: mergeMessages(previous.messages, page.messages), error: "" }
        : { username: selected, user: page.user, messages: page.messages, hasMore: page.hasMore, error: "" });
      setConversations((previous) => previous?.map((entry) =>
        entry.user.username === selected ? { ...entry, unread: 0 } : entry) ?? previous);
    }).catch((error) => {
      if (controller.signal.aborted) return;
      const message = errorMessage(error, "Could not load this conversation.");
      setThread((previous) => previous?.username === selected
        ? { ...previous, error: message }
        : { username: selected, messages: [], hasMore: false, error: message });
    });
    return () => controller.abort();
  }, [selected, threadAttempt]);

  const pageVisible = () => document.visibilityState === "visible";

  function onSocketEvent(event: DirectMessageEvent) {
    const viewing = selected && pageVisible() ? selected : null;
    setConversations((previous) => applyEventToConversations(previous, event, viewing));
    setThread((previous) => previous
      ? { ...previous, messages: applyEventToMessages(previous.messages, previous.username, event) }
      : previous);
    if (event.kind === "dm" && !event.message.mine && event.with.username === viewing) {
      setThreadAttempt((attempt) => attempt + 1);
    }
  }

  const socketStatus = useDirectMessageSocket(onSocketEvent, () => {
    setListAttempt((attempt) => attempt + 1);
    setThreadAttempt((attempt) => attempt + 1);
  });

  useEffect(() => {
    if (!selected) return;
    const onVisible = () => {
      if (pageVisible()) setThreadAttempt((attempt) => attempt + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [selected]);

  useEffect(() => {
    const onFriendUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ oldUsername?: string; username?: string }>).detail;
      setListAttempt((attempt) => attempt + 1);
      if (detail?.oldUsername && detail?.username && detail.oldUsername !== detail.username && selected === detail.oldUsername) {
        setParams({ with: detail.username }, { replace: true });
      } else if (selected && (detail?.username === selected || detail?.oldUsername === selected)) {
        setThreadAttempt((attempt) => attempt + 1);
      }
    };
    window.addEventListener("friend-updated", onFriendUpdated);
    return () => window.removeEventListener("friend-updated", onFriendUpdated);
  }, [selected, setParams]);

  const [loadingEarlier, setLoadingEarlier] = useState(false);
  async function loadEarlier() {
    if (!current || current.messages.length === 0) return;
    const username = current.username;
    setLoadingEarlier(true);
    try {
      const page = await readThread(username, { before: current.messages[0].id });
      setThread((previous) => previous?.username === username
        ? { ...previous, messages: mergeMessages(page.messages, previous.messages), hasMore: page.hasMore }
        : previous);
    } catch (error) {
      setThread((previous) => previous?.username === username
        ? { ...previous, error: errorMessage(error, "Could not load earlier messages.") }
        : previous);
    } finally {
      setLoadingEarlier(false);
    }
  }

  const endRef = useRef<HTMLLIElement>(null);
  const lastId = current?.messages.at(-1)?.id;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [lastId, selected]);

  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");

  async function send(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!selected || !text || sending) return;
    setSending(true);
    setSendError("");
    try {
      const message = await sendDirectMessage(selected, text);
      setDraft("");
      setThread((previous) => previous?.username === selected
        ? { ...previous, messages: mergeMessages(previous.messages, [message]) }
        : previous);
      const user = current?.user;
      if (user) {
        setConversations((previous) => applyEventToConversations(previous, { kind: "dm", with: user, message }, selected));
      } else {
        setListAttempt((attempt) => attempt + 1);
      }
    } catch (error) {
      setSendError(errorMessage(error, "Message not sent. Try again."));
    } finally {
      setSending(false);
    }
  }

  function open(username: string | null) {
    setDraft("");
    setSendError("");
    setParams(username ? { with: username } : {});
  }

  const friendByName = new Map(friends.map((friend) => [friend.username ?? friend.name, friend]));
  const talkedTo = new Set(conversations?.map((entry) => entry.user.username));
  const newContacts = friends.filter((friend) => !talkedTo.has(friend.username ?? friend.name));
  const activeFriend = selected ? friendByName.get(selected) : undefined;
  const displayNameOf = (user?: { username: string; displayName?: string | null }, fallback = "") =>
    user?.displayName?.trim() || user?.username || fallback;
  const selectedLabel = current?.user
    ? displayNameOf(current.user, selected ?? "")
    : (activeFriend?.name ?? selected ?? "");
  const lastMine = current ? [...current.messages].reverse().find((message) => message.mine) : undefined;

  return (
    <div className="min-h-screen">
      <AppNav hasUnreadMessages={conversations?.some(({ unread }) => unread > 0) ?? false} />
      <main className="mx-auto max-w-6xl px-4 py-8 md:px-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-[32px] font-medium leading-tight tracking-[-0.01em] text-secondary">Messages</h1>
          <IconButton label="Refresh conversations" onClick={() => { setListAttempt((a) => a + 1); setThreadAttempt((a) => a + 1); }}>
            <RotateCw className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
        <p className="mt-1 text-muted-foreground">
          Private conversations with your friends
          {socketStatus === "reconnecting" && (
            <span role="status" className="ms-2 text-sm text-destructive">· Reconnecting — new messages may be delayed</span>
          )}
        </p>

        <div className="mt-8 grid h-[calc(100dvh-14rem)] min-h-[28rem] gap-6 md:grid-cols-[20rem_minmax(0,1fr)]">
          <Card as="section" aria-labelledby="conversations-title" className={`min-h-0 flex-col overflow-hidden ${selected ? "hidden md:flex" : "flex"}`}>
            <h2 id="conversations-title" className="border-b border-border px-5 py-4 text-lg font-medium text-secondary">Conversations</h2>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {listError && <p role="alert" className="p-3 text-sm text-destructive">{listError}</p>}
              {conversations === null && !listError && <p role="status" className="p-3 text-sm text-muted-foreground">Loading conversations…</p>}
              {conversations?.length === 0 && newContacts.length === 0 && (
                <p className="p-3 text-sm text-muted-foreground">
                  No conversations yet. <Link to="/friends" className="font-medium text-secondary underline underline-offset-4">Add friends</Link> to start messaging.
                </p>
              )}
              <ul className="space-y-1">
                {conversations?.map(({ user, lastMessage, unread }) => {
                  const name = displayNameOf(user);
                  return (
                    <li key={user.id}>
                      <button
                        type="button"
                        onClick={() => open(user.username)}
                        aria-current={selected === user.username ? "true" : undefined}
                        className={`flex w-full items-center gap-3 rounded-xl p-3 text-left transition-colors duration-150 hover:bg-background/60 focus-visible:outline-2 focus-visible:outline-ring ${selected === user.username ? "bg-background" : ""}`}
                      >
                        <Avatar src={user.avatar ?? friendByName.get(user.username)?.photo} name={name} className="size-10 text-sm" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2">
                            <span className={`truncate text-secondary ${unread ? "font-semibold" : "font-medium"}`}>{name}</span>
                            <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">{formatWhen(lastMessage.sentAt)}</span>
                          </span>
                          <span className="flex items-center gap-2">
                            <span className={`truncate text-sm ${unread ? "text-secondary" : "text-muted-foreground"}`}>
                              {lastMessage.mine ? "You: " : ""}{lastMessage.text}
                            </span>
                            {unread > 0 && (
                              <span className="ml-auto shrink-0 rounded-full bg-primary px-2 py-0.5 text-xs font-medium tabular-nums text-white">
                                <span className="sr-only">Unread messages: </span>{unread}
                              </span>
                            )}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              {newContacts.length > 0 && (
                <>
                  <h3 className="px-3 pb-1 pt-4 text-xs font-medium uppercase tracking-wide text-muted-foreground">Start a conversation</h3>
                  <ul className="space-y-1">
                    {newContacts.map((friend) => {
                      const handle = friend.username ?? friend.name;
                      return (
                        <li key={handle}>
                          <button
                            type="button"
                            onClick={() => open(handle)}
                            aria-current={selected === handle ? "true" : undefined}
                            className={`flex w-full items-center gap-3 rounded-xl p-3 text-left transition-colors duration-150 hover:bg-background/60 focus-visible:outline-2 focus-visible:outline-ring ${selected === handle ? "bg-background" : ""}`}
                          >
                            <Avatar src={friend.photo} name={friend.name} className="size-10 text-sm" />
                            <span className="min-w-0">
                              <span className="block truncate font-medium text-secondary">{friend.name}</span>
                              <StatusDot online={friend.online} />
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          </Card>

          <Card as="section" aria-label={selected ? `Conversation with ${selectedLabel}` : "Conversation"} className={`min-h-0 flex-col overflow-hidden ${selected ? "flex" : "hidden md:flex"}`}>
            {!selected ? (
              <div className="flex flex-1 items-center justify-center p-6 text-center text-muted-foreground">
                Pick a conversation or a friend to start messaging.
              </div>
            ) : (
              <>
                <header className="flex items-center gap-3 border-b border-border px-4 py-3">
                  <IconButton label="Back to conversations" className="md:hidden" onClick={() => open(null)}>
                    <ArrowLeft className="size-4" aria-hidden="true" />
                  </IconButton>
                  <Avatar src={current?.user?.avatar ?? activeFriend?.photo} name={selectedLabel} className="size-10 text-sm" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-secondary">{selectedLabel}</p>
                    {activeFriend && <StatusDot online={activeFriend.online} />}
                  </div>
                </header>

                <ul className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite" aria-relevant="additions">
                  {current?.hasMore && (
                    <li className="flex justify-center">
                      <Button variant="subtle" size="sm" onClick={loadEarlier} disabled={loadingEarlier}>
                        {loadingEarlier ? "Loading…" : "Load earlier messages"}
                      </Button>
                    </li>
                  )}
                  {!current && <li role="status" className="text-sm text-muted-foreground">Loading messages…</li>}
                  {current?.user && current.messages.length === 0 && (
                    <li className="text-center text-sm text-muted-foreground">No messages yet. Say hi to {selectedLabel}!</li>
                  )}
                  {current?.messages.map((message) => (
                    <li key={message.id} className={`flex flex-col ${message.mine ? "items-end" : "items-start"}`}>
                      <p
                        className={`w-fit max-w-[80%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${
                          message.mine
                            ? "rounded-br-[4px] bg-secondary text-white"
                            : "rounded-bl-[4px] bg-background text-secondary"
                        }`}
                      >
                        {message.text}
                      </p>
                      <span className="mt-1 text-xs tabular-nums text-muted-foreground">
                        {formatWhen(message.sentAt)}
                        {message.id === lastMine?.id && message.readAt !== null && " · Seen"}
                      </span>
                    </li>
                  ))}
                  <li ref={endRef} aria-hidden="true" />
                </ul>

                {current?.error && (
                  <p role="alert" className="px-4 pb-2 text-sm text-destructive">
                    {current.error} <Button variant="subtle" size="sm" onClick={() => setThreadAttempt((a) => a + 1)}>Try again</Button>
                  </p>
                )}
                {sendError && <p role="alert" className="px-4 pb-2 text-sm text-destructive">{sendError}</p>}

                <form onSubmit={send} className="flex items-center gap-2 border-t border-border p-4">
                  <label htmlFor="dm-message" className="sr-only">Message {selectedLabel}</label>
                  <input
                    id="dm-message"
                    type="text"
                    placeholder={`Message ${selectedLabel}`}
                    value={draft}
                    maxLength={DIRECT_MESSAGE_MAX_LENGTH}
                    autoComplete="off"
                    onChange={(event) => setDraft(event.target.value)}
                    className="h-11 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-sm text-secondary outline-none transition-colors duration-150 placeholder:text-muted-foreground/80 focus-visible:border-secondary/40 focus-visible:ring-2 focus-visible:ring-ring/20"
                  />
                  <IconButton type="submit" variant="solid" label="Send message" className="disabled:opacity-50" disabled={sending || !draft.trim()}>
                    <SendHorizontal className="size-[18px]" aria-hidden="true" />
                  </IconButton>
                </form>
              </>
            )}
          </Card>
        </div>
      </main>
    </div>
  );
}
