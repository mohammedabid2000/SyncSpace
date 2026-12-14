import { useState } from "react";
import { errorMessage } from "../api/client";
import Button from "../components/Button";
import { giveBrowserControl, kickRoomMember, setRoomMemberRole } from "../data/rooms";
import type { Room } from "../data/types";

type Member = NonNullable<Room["members"]>[number];
type Action = "control" | "moderator" | "member" | "kick";

export default function RoomPermissions({
  roomId,
  hostId,
  member,
  controlling,
  canManage = true,
  canKick = true,
  onRoleChange,
  onKick,
}: {
  roomId: string;
  hostId: string;
  member: Member;
  controlling: boolean;
  canManage?: boolean;
  canKick?: boolean;
  onRoleChange: (role: "MODERATOR" | "MEMBER") => void;
  onKick: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmKick, setConfirmKick] = useState(false);

  async function change(action: Action) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      if (action === "control") {
        await giveBrowserControl(roomId, controlling ? hostId : member.userId);
        setNotice(controlling ? "You now control the browser." : `${member.name} now controls the browser.`);
      } else if (action === "kick") {
        await kickRoomMember(roomId, member.userId);
        onKick();
      } else {
        const role = action === "moderator" ? "MODERATOR" : "MEMBER";
        await setRoomMemberRole(roomId, member.userId, role);
        onRoleChange(role);
      }
    } catch (error) {
      setError(errorMessage(error, "Could not update room permissions."));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mt-5 text-center" aria-label="Member permissions">
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
      {confirmKick ? (
        <div className="mt-3 grid gap-2">
          <p className="text-sm">Remove {member.name} from this room?</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="danger" disabled={pending} onClick={() => change("kick")}>Remove {member.name}</Button>
            <Button size="sm" variant="subtle" disabled={pending} onClick={() => setConfirmKick(false)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap justify-center gap-2">
          {canManage && (
            <>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => change("control")}>
                {controlling ? "Take back control" : "Give control"}
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => change(member.role === "MODERATOR" ? "member" : "moderator")}>
                {member.role === "MODERATOR" ? "Remove moderator role" : "Make moderator"}
              </Button>
            </>
          )}
          {canKick && (
            <Button size="sm" variant="dangerOutline" disabled={pending} onClick={() => setConfirmKick(true)}>Kick</Button>
          )}
        </div>
      )}
    </section>
  );
}
