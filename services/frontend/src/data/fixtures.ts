// Every piece of stand-in data lives here and nowhere else.
//
// The UI is finished before the backend is, so components read through the
// repositories in `data/people.ts` and `data/rooms.ts`, which serve these fixtures
// today. When the endpoints exist, those two files change and the components do not.

import yasserPhoto from "../assets/avatars/yasser.svg";
import linaPhoto from "../assets/avatars/lina.svg";
import adamPhoto from "../assets/avatars/adam.svg";
import saraPhoto from "../assets/avatars/sara.svg";
import omarPhoto from "../assets/avatars/omar.svg";
import nadiaPhoto from "../assets/avatars/nadia.svg";
import karimPhoto from "../assets/avatars/karim.svg";
import youssefPhoto from "../assets/avatars/youssef.svg";
import inesPhoto from "../assets/avatars/ines.svg";
import defaultCover from "../assets/defaultCover.webp";
import type {
  Account,
  ChatMessage,
  DirectMessage,
  FriendshipStatus,
  Participant,
  Person,
  Room,
} from "./types";

export const DEFAULT_COVER = defaultCover;

export const fixtureAccount: Account = {
  name: "Yasser",
  email: "yasser@example.com",
  photo: yasserPhoto,
  cover: defaultCover,
};

export const fixturePeople: Person[] = [
  { name: "Lina", photo: linaPhoto, online: true },
  { name: "Adam", photo: adamPhoto, online: false },
  { name: "Sara", photo: saraPhoto, online: true },
  { name: "Omar", photo: omarPhoto, online: false },
  { name: "Nadia", photo: nadiaPhoto, online: true },
  { name: "Karim", photo: karimPhoto, online: false },
  { name: "Youssef", photo: youssefPhoto, online: true },
  { name: "Ines", photo: inesPhoto, online: false },
];

export const fixtureRelationships: ReadonlyArray<readonly [string, FriendshipStatus]> = [
  ["Lina", "friend"],
  ["Adam", "friend"],
  ["Sara", "friend"],
  ["Omar", "friend"],
  ["Nadia", "incoming"],
  ["Karim", "incoming"],
];

/** Minutes ago as epoch ms — keeps fixtures looking fresh on every load. */
const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;

export const fixtureThreads: Record<string, DirectMessage[]> = {
  Lina: [
    { id: "lina-1", text: "Are we still on for movie night?", sentAt: minutesAgo(36), outgoing: false },
    { id: "lina-2", text: "Yep! I'll start the room in a bit.", sentAt: minutesAgo(35), outgoing: true },
    { id: "lina-3", text: "Perfect, send me the invite when it's ready.", sentAt: minutesAgo(34), outgoing: false },
  ],
  Adam: [
    { id: "adam-1", text: "I've got a film for the next watch party.", sentAt: minutesAgo(128), outgoing: false },
  ],
};

/** Participants of the fixture room, including the signed-in user as host. */
export const fixtureParticipants: Participant[] = [
  { name: fixtureAccount.name, photo: fixtureAccount.photo, online: true, role: "host" },
  { name: "Lina", photo: linaPhoto, online: true, role: "controller" },
  { name: "Adam", photo: adamPhoto, online: true, role: "spectator" },
];

export const fixtureRooms: Room[] = [
  {
    id: "friday-movie-night",
    name: "Friday movie night",
    visibility: "public",
    hostName: "Yasser",
    peopleLimit: 10,
    participantCount: 3,
    createdAt: minutesAgo(12),
    nowPlaying: "Trailers",
  },
  {
    id: "late-night-docs",
    name: "Late night documentaries",
    visibility: "public",
    hostName: "Sara",
    peopleLimit: 8,
    participantCount: 5,
    createdAt: minutesAgo(48),
    nowPlaying: "Deep sea, episode 2",
  },
  {
    id: "anime-marathon",
    name: "Anime marathon",
    visibility: "public",
    hostName: "Youssef",
    peopleLimit: 20,
    participantCount: 14,
    createdAt: minutesAgo(95),
  },
  {
    id: "study-with-me",
    name: "Study with me",
    visibility: "public",
    hostName: "Nadia",
    peopleLimit: 6,
    participantCount: 2,
    createdAt: minutesAgo(140),
  },
];

/** Chat history a room starts with, so the panel is never empty in the preview. */
export const fixtureChat: ChatMessage[] = [
  { id: "seed-1", author: "Yasser", text: "Ready for movie night?", sentAt: minutesAgo(8) },
  { id: "seed-2", author: "Lina", text: "Ready when you are!", sentAt: minutesAgo(7) },
  { id: "seed-3", author: "Adam", text: "Just joined!", sentAt: minutesAgo(6) },
];
