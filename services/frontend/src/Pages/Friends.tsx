import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Search, UserPlus, UserMinus, Check, X, RotateCw, MessageCircle } from "lucide-react";
import AppNav from "../components/AppNav";
import LegalFooter from "../components/LegalFooter";
import PopUp from "../components/PopUp";
import Avatar from "../components/Avatar";
import Button from "../components/Button";
import { buttonClasses } from "../components/buttonStyles";
import IconButton from "../components/IconButton";
import Card from "../components/Card";
import StatusDot from "../components/StatusDot";
import Toast from "../components/Toast";
import { errorMessage } from "../api/client";
import { searchFriends } from "../social/friendsApi";
import type { FriendshipStatus, Person } from "../data/types";
import { useSocial } from "../social/socialContext";

function Friends() {
  const { relationships, friends, requests, setRelationship, loading, error, reload } = useSocial();
  const [query, setQuery] = useState("");

  const [profile, setProfile] = useState<Person | null>(null);
  const [toRemove, setToRemove] = useState<Person | null>(null);
  const [toast, setToast] = useState("");
  const handleOf = (person: Person) => person.username ?? person.name;

  const [searchResult, setSearchResult] = useState<{ query: string; people: Person[]; error?: string } | null>(null);
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState("");

  const onlineCount = friends.filter((friend) => friend.online).length;
  const search = query.trim();
  const result = searchResult?.query === search ? searchResult : null;
  const results = result?.people ?? [];

  useEffect(() => {
    if (!search) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchFriends(search, controller.signal).then((people) => {
        if (!controller.signal.aborted) setSearchResult({ query: search, people });
      }).catch((error) => {
        if (!controller.signal.aborted) setSearchResult({ query: search, people: [], error: errorMessage(error, "Could not search for users.") });
      });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [search]);

  async function updateRelationship(name: string, status: FriendshipStatus | null, message?: string) {
    setWorking(true);
    setActionError("");
    try {
      await setRelationship(name, status);
      if (message) setToast(message);
      return true;
    } catch (error) {
      setActionError(errorMessage(error, "Could not update the friendship. Try again."));
      return false;
    } finally {
      setWorking(false);
    }
  }

  function sendRequest(person: Person) {
    return updateRelationship(handleOf(person), "outgoing", `Request sent to ${person.name}`);
  }

  function acceptRequest(person: Person) {
    return updateRelationship(handleOf(person), "friend", `You and ${person.name} are now friends`);
  }

  function declineRequest(person: Person) {
    return updateRelationship(handleOf(person), null);
  }

  async function confirmRemove() {
    if (toRemove && await updateRelationship(handleOf(toRemove), null, `${toRemove.name} was removed from your friends`)) {
      setToRemove(null);
      setProfile(null);
    }
  }

  function searchAction(person: Person) {
    const handle = handleOf(person);
    if (relationships.get(handle) === "friend") {
      return <span className="text-sm text-muted-foreground">Friends</span>;
    }
    if (relationships.get(handle) === "outgoing") {
      return <span className="text-sm text-muted-foreground">Requested</span>;
    }
    if (relationships.get(handle) === "incoming") {
      return <Button size="sm" disabled={working || loading} onClick={() => acceptRequest(person)}>Accept</Button>;
    }
    return (
      <Button variant="outline" size="sm" disabled={working || loading || Boolean(error)} onClick={() => sendRequest(person)}>
        <UserPlus className="size-4" aria-hidden="true" />
        Add
      </Button>
    );
  }

  return (
    <div className="min-h-screen">
      <AppNav />

      <main className="mx-auto max-w-6xl px-4 py-8 md:px-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-[32px] font-medium leading-tight tracking-[-0.01em] text-secondary">Friends</h1>
          <IconButton label="Refresh friends and requests" onClick={reload} disabled={loading || working}>
            <RotateCw className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
        <p className="mt-1 text-muted-foreground">Find people, answer requests and see who&apos;s online</p>

        {error && <p role="alert" className="mt-4 text-destructive">{error} <Button variant="subtle" onClick={reload}>Try again</Button></p>}
        {actionError && !toRemove && <p role="alert" className="mt-4 text-destructive">{actionError}</p>}

        <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_23rem]">

          <Card as="section" aria-labelledby="friends-title" className="p-6">
            <div className="flex items-baseline justify-between gap-4">
              <h2 id="friends-title" className="text-lg font-medium text-secondary">
                Your friends <span className="ms-1 tabular-nums text-muted-foreground">{friends.length}</span>
              </h2>
              <span className="text-sm tabular-nums text-muted-foreground">{onlineCount} online</span>
            </div>

            {loading ? <p role="status" className="mt-6 text-muted-foreground">Loading friends…</p> : friends.length === 0 ? (
              <p className="mt-6 text-muted-foreground">No friends yet. Search for people to add them.</p>
            ) : (
              <ul className="mt-4 grid gap-3 sm:grid-cols-2">
                {friends.map((friend) => {
                  const { name } = friend;
                  return (
                    <li key={handleOf(friend)} className="flex items-center gap-3 rounded-xl border border-border p-3 transition-colors duration-150 hover:bg-background/60">
                      <button
                        type="button"
                        onClick={() => setProfile(friend)}
                        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <Avatar src={friend.photo} name={friend.name} className="size-11 text-sm" />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-secondary">{name}</span>
                          <StatusDot online={friend.online} />
                        </span>
                      </button>
                      <IconButton variant="danger" label={`Remove ${name} from friends`} onClick={() => setToRemove(friend)}>
                        <UserMinus className="size-[18px]" aria-hidden="true" />
                      </IconButton>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <div className="flex flex-col gap-6">
            <Card as="section" aria-labelledby="add-title" className="p-6">
              <h2 id="add-title" className="text-lg font-medium text-secondary">Add friends</h2>
                <label htmlFor="friend-search" className="sr-only">Search by name or username</label>
                <div className="mt-4 flex h-10 items-center gap-2 rounded-lg border border-input bg-background px-3 transition-colors duration-150 focus-within:border-secondary/40 focus-within:ring-2 focus-within:ring-ring/20">
                  <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <input
                    id="friend-search"
                    type="search"
                    placeholder="Search by name or username"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="h-full min-w-0 flex-1 bg-transparent text-sm text-secondary outline-none placeholder:text-muted-foreground/80"
                  />
                </div>

                {search && (
                  !result ? <p role="status" className="mt-4 text-sm text-muted-foreground">Searching…</p> :
                  result.error ? <p role="alert" className="mt-4 text-sm text-destructive">{result.error}</p> :
                  results.length === 0 ? (
                    <p className="mt-4 text-sm text-muted-foreground">No one named &quot;{query.trim()}&quot;</p>
                  ) : (
                    <ul className="mt-4 space-y-3">
                      {results.map((u) => (
                        <li key={handleOf(u)} className="flex items-center gap-3">
                          <Avatar src={u.photo} name={u.name} className="size-9 text-sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-secondary">{u.name}</span>
                            {u.username && <span className="block truncate text-xs text-muted-foreground">@{u.username}</span>}
                          </span>
                          {searchAction(u)}
                        </li>
                      ))}
                    </ul>
                  )
                )}
            </Card>

            <Card as="section" aria-labelledby="requests-title" className="p-6">
              <h2 id="requests-title" className="text-lg font-medium text-secondary">
                Requests <span className="ms-1 tabular-nums text-muted-foreground">{requests.length}</span>
              </h2>
              {loading ? <p role="status" className="mt-4 text-muted-foreground">Loading requests…</p> : requests.length === 0 ? (
                <p className="mt-4 text-sm text-muted-foreground">No pending requests</p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {requests.map((person) => (
                    <li key={handleOf(person)} className="flex items-center gap-3">
                      <Avatar src={person.photo} name={person.name} className="size-9 text-sm" />
                      <span className="flex-1 truncate font-medium text-secondary">{person.name}</span>
                      <IconButton variant="solid" size="sm" label={`Accept ${person.name}'s request`} disabled={working || loading} onClick={() => acceptRequest(person)}>
                        <Check className="size-4" aria-hidden="true" />
                      </IconButton>
                      <IconButton variant="danger" size="sm" label={`Decline ${person.name}'s request`} disabled={working || loading} onClick={() => declineRequest(person)}>
                        <X className="size-4" aria-hidden="true" />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      </main>

      <PopUp showPopUp={profile !== null && toRemove === null} closePopUp={() => setProfile(null)} title="Profile">
        {profile && (
          <div className="mt-5 flex flex-col items-center gap-2 text-center">
            <Avatar src={profile.photo} name={profile.name} className="size-24 text-3xl" />
            <p className="mt-2 text-xl font-medium text-secondary">{profile.name}</p>
            {profile.username && <p className="text-sm text-muted-foreground">@{profile.username}</p>}
            <StatusDot online={profile.online} />
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link to={`/messages?with=${encodeURIComponent(handleOf(profile))}`} className={buttonClasses({})}>
                <MessageCircle className="size-4" aria-hidden="true" />
                Message
              </Link>
              <Button variant="dangerOutline" onClick={() => setToRemove(profile)}>
                <UserMinus className="size-4" aria-hidden="true" />
                Remove friend
              </Button>
            </div>
          </div>
        )}
      </PopUp>

      <PopUp showPopUp={toRemove !== null} closePopUp={() => setToRemove(null)} title="Remove friend?">
        <p className="mt-2 text-muted-foreground">
          {toRemove?.name} will be removed from your friends. You can add them again later.
        </p>
        {actionError && <p role="alert" className="mt-3 text-destructive">{actionError}</p>}
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="subtle" onClick={() => setToRemove(null)}>Cancel</Button>
          <Button variant="danger" onClick={confirmRemove} disabled={working}>Remove</Button>
        </div>
      </PopUp>

      <LegalFooter />
      <Toast message={toast} onDone={() => setToast("")} />
    </div>
  );
}

export default Friends;
