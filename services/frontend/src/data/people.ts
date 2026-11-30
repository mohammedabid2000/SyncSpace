// People repository — the one place the UI asks about users.
// Today it answers from fixtures; later these three functions call the backend
// and every component keeps working unchanged.

import { fixtureAccount, fixturePeople } from "./fixtures";
import type { Account, Person } from "./types";

export function getAccount(): Account {
  return fixtureAccount;
}

export function listPeople(): Person[] {
  return fixturePeople;
}

export function findPerson(name: string): Person | undefined {
  return fixturePeople.find((person) => person.name === name);
}

/**
 * Someone we know of but have no record for — a participant who joined a room
 * from outside our friend list. Renders as the default letter avatar.
 */
export function unknownPerson(name: string): Person {
  return { name, online: true };
}
