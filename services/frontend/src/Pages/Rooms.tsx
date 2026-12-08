import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { RotateCw, Users } from "lucide-react";
import AppNav from "../components/AppNav";
import Button from "../components/Button";
import Card from "../components/Card";
import { LoadingStatus, RoomCardSkeleton } from "../components/Skeleton";
import { buttonClasses } from "../components/buttonStyles";
import { errorMessage } from "../api/client";
import { joinInvitedRoom, readRoomInvitations, roomInvitationsRead } from "../data/roomInvitations";
import type { RoomInvitation } from "../data/roomInvitations";
import { listPublicRooms } from "../data/rooms";
import { formatAge } from "../data/types";
import type { Room } from "../data/types";

// Browse the public rooms — "users can view active public rooms" from the subject.
// Private rooms never appear here; they are reachable only through their invite link.

/** The outcome of one load, tagged with the attempt that asked for it. */
type Result =
  | { attempt: number; status: "ready"; rooms: Room[] }
  | { attempt: number; status: "failed" };

export default function Rooms() {
  const notice = useLocation().state?.notice;
  const navigate = useNavigate();
  const [invitations, setInvitations] = useState<RoomInvitation[]>([]);
  const [joining, setJoining] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState("");
  const [inboxUnavailable, setInboxUnavailable] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const invitations = await readRoomInvitations(controller.signal);
        if (!controller.signal.aborted) {
          setInvitations(invitations);
          setInboxUnavailable(false);
          window.dispatchEvent(new Event(roomInvitationsRead));
        }
      } catch {
        if (!controller.signal.aborted) setInboxUnavailable(true);
      }
      if (!controller.signal.aborted) timer = window.setTimeout(refresh, 10_000);
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);

  async function accept(roomId: string) {
    setJoining(roomId);
    setInviteError("");
    try {
      await joinInvitedRoom(roomId);
      navigate(`/room/${roomId}`);
    } catch (error) {
      setInviteError(errorMessage(error, "Could not join the invited room."));
      setJoining(null);
    }
  }
  /** Bumped to re-run the load when the user retries. */
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    let active = true;
    listPublicRooms()
      .then((rooms) => {
        if (active) setResult({ attempt, status: "ready", rooms });
      })
      .catch(() => {
        if (active) setResult({ attempt, status: "failed" });
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  // Anything older than the current attempt is still in flight, so it reads as
  // loading — no extra state to reset, and no setState during the effect body.
  const current = result?.attempt === attempt ? result : null;
  const load = current?.status ?? "loading";
  const rooms = current?.status === "ready" ? current.rooms : [];

  return (
    <div className="min-h-screen">
      <AppNav />

      <main className="mx-auto max-w-6xl px-4 py-8 md:px-6">
        <h1 className="text-[32px] font-medium leading-tight tracking-[-0.01em] text-secondary">Browse rooms</h1>
        <p className="mt-1 text-muted-foreground">Public watch parties anyone can join right now</p>

        {typeof notice === "string" && <p role="status" className="mt-4">{notice}</p>}

        {inboxUnavailable && <p role="status" className="mt-4 text-muted-foreground">Could not load room invitations.</p>}
        {inviteError && <p role="alert" className="mt-4 text-destructive">{inviteError}</p>}
        {!!invitations.length && (
          <section aria-labelledby="room-invitations-heading" className="mt-6">
            <h2 id="room-invitations-heading" className="mb-2 text-lg font-medium text-secondary">Room invitations</h2>
            <ul className="space-y-2">
              {invitations.map(({ roomId, room, sender }) => (
                <Card as="li" key={roomId} className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{room.name}</p>
                    <p className="truncate text-sm text-muted-foreground">Invited by {sender.displayName || sender.username}</p>
                  </div>
                  <Button size="sm" disabled={joining !== null} onClick={() => accept(roomId)}>
                    {joining === roomId ? "Joining…" : "Join"}
                  </Button>
                </Card>
              ))}
            </ul>
          </section>
        )}

        {load === "loading" && (
          <>
            <LoadingStatus label="Loading public rooms" />
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <RoomCardSkeleton />
              <RoomCardSkeleton />
              <RoomCardSkeleton />
            </div>
          </>
        )}

        {load === "failed" && (
          <Card className="mt-8 flex flex-col items-start gap-4 p-6">
            <p className="text-muted-foreground">The room list could not be loaded.</p>
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              <RotateCw className="size-4" aria-hidden="true" />
              Try again
            </Button>
          </Card>
        )}

        {load === "ready" && rooms.length === 0 && (
          <Card className="mt-8 p-6">
            <p className="text-muted-foreground">
              No public rooms right now.{" "}
              <Link to="/home" className="font-medium text-secondary underline underline-offset-4">
                Start one
              </Link>{" "}
              and it will show up here.
            </p>
          </Card>
        )}

        {load === "ready" && rooms.length > 0 && (
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rooms.map((room) => {
              return (
                <Card as="li" key={room.id} className="flex flex-col p-5">
                  <h2 className="truncate text-lg font-medium text-secondary">{room.name}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {room.description || "Watch together in this room"}
                  </p>

                  <div className="mt-4 flex items-center gap-2">
                    <span className="flex shrink-0 items-center gap-1 text-sm tabular-nums text-muted-foreground">
                      <Users className="size-4" aria-hidden="true" />
                      {room.participantCount} members
                    </span>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground">Started {formatAge(room.createdAt)}</span>
                    <Link
                      to={`/room/${room.id}`}
                      className={buttonClasses({ variant: "secondary", size: "sm" })}
                    >
                      Join
                    </Link>
                  </div>
                </Card>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
