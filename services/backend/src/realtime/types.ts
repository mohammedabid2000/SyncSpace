export type RoomRole = 'host' | 'controller' | 'spectator';

export interface Participant {
  userId?: string;
  name: string;
  photo?: string;
  online: boolean;
  role: RoomRole;
}

export type DeliveryStatus = 'pending' | 'sent' | 'failed';

export interface ChatMessage {
  id: string;
  author: string;
  text: string;
  sentAt: number;
  status?: DeliveryStatus;
}

export type RoomEvent =
  | { kind: "member-kicked"; userId: string }
  | { kind: "browser-controller"; userId: string }
  | { kind: "room-closed" }
  | { kind: "host-changed"; userId: string }
  | { kind: "profile-updated"; userId: string; name: string; photo?: string | null }
  /** Someone said something in the room chat. */
  | { kind: 'chat'; message: ChatMessage }
  /** A pointer moved, in stream coordinates (0..1). */
  | { kind: 'cursor'; name: string; x: number; y: number }
  /** Full participant list — sent on join so a newcomer sees everyone at once. */
  | { kind: 'presence'; participants: Participant[] }
  /** One participant arrived. */
  | { kind: 'join'; participant: Participant }
  /** One participant left. */
  | { kind: 'leave'; name: string }
  /** The host changed what someone may do. */
  | { kind: 'role'; name: string; role: RoomRole }
  /** Someone is typing in the chat. */
  | { kind: 'typing'; name: string }
  /** The virtual browser was started or stopped. */
  | { kind: 'browser'; started: boolean };
