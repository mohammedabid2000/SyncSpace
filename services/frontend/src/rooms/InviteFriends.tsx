import { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { errorMessage } from "../api/client";
import { inviteFriendToRoom } from "../data/roomInvitations";
import { listFriends } from "../social/friendsApi";
import Avatar from "../components/Avatar";
import Button from "../components/Button";
import IconButton from "../components/IconButton";
import PopUp from "../components/PopUp";

type Friend = Awaited<ReturnType<typeof listFriends>>[number]["user"];

export default function InviteFriends({ roomId }: { roomId: string }) {
  const [open, setOpen] = useState(false);
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<string[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    listFriends(controller.signal).then((friends) => {
      if (!controller.signal.aborted) setFriends(friends.map(({ user }) => user));
    }).catch((error) => {
      if (!controller.signal.aborted) setError(errorMessage(error, "Could not load your friends."));
    });
    return () => controller.abort();
  }, [open]);

  async function send(friend: Friend) {
    setSending(friend.id);
    setError("");
    try {
      await inviteFriendToRoom(roomId, friend.id);
      setSent((previous) => [...previous, friend.id]);
    } catch (error) {
      setError(errorMessage(error, "Could not send the invitation."));
    } finally {
      setSending(null);
    }
  }

  return (
    <>
      <IconButton label="Invite friends" onClick={() => { setError(""); setFriends(null); setOpen(true); }}>
        <UserPlus className="size-[18px]" aria-hidden="true" />
      </IconButton>
      <PopUp title="Invite friends" showPopUp={open} closePopUp={() => setOpen(false)}>
        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
        {!friends && !error && <p role="status" className="mt-4">Loading friends…</p>}
        {friends?.length === 0 && <p className="mt-4 text-muted-foreground">You don’t have any friends to invite yet.</p>}
        {!!friends?.length && (
          <ul className="mt-4 divide-y divide-border">
            {friends.map((friend) => {
              const label = friend.displayName?.trim() || friend.username;
              return (
                <li key={friend.id} className="flex items-center gap-3 py-2">
                  <Avatar src={friend.avatar ?? undefined} name={label} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{label}</p>
                    <p className="truncate text-xs text-muted-foreground">@{friend.username}</p>
                  </div>
                  <Button size="sm" disabled={sending !== null || sent.includes(friend.id)} onClick={() => send(friend)}>
                    {sent.includes(friend.id) ? "Sent" : sending === friend.id ? "Sending…" : "Invite"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </PopUp>
    </>
  );
}
