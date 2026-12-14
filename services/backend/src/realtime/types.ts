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
  /** Sender's user ID: display names are not unique. */
  authorId?: string;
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
  | { kind: 'chat'; message: ChatMessage }
  | { kind: 'cursor'; name: string; x: number; y: number }
  | { kind: 'presence'; participants: Participant[] }
  | { kind: 'join'; participant: Participant }
  | { kind: 'leave'; name: string; userId?: string }
  | { kind: 'role'; name: string; role: RoomRole; userId?: string }
  | { kind: 'typing'; name: string }
  | { kind: 'browser'; started: boolean };
