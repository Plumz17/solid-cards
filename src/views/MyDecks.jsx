import { useEffect, useState } from "react";
import { listDecks } from "../solid/pod.js";
import { parseLink } from "../solid/sharing.js";
import { Loading, Empty, ErrorBox } from "../components.jsx";

// Deck list + "Paste a deck link" field.
export default function MyDecks({ container, decks, setDecks, onOpen, onNew, onPreview, onStudy, onFriends }) {
  const [error, setError] = useState("");     // message if loading failed
  const [attempt, setAttempt] = useState(0);
  const [link, setLink] = useState("");       // text typed in the "paste a link" field
  const [linkError, setLinkError] = useState("");

  // Load deck content only; permission checks are handled from the editor on demand.
  useEffect(() => {
    if (decks !== null) return undefined;
    let active = true;
    setError("");
    listDecks(container)
      .then((result) => { if (active) setDecks(result); })
      .catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [container, decks, setDecks, attempt]);

  const load = () => {
    setError("");
    setDecks(null);
    setAttempt((current) => current + 1);
  };

  // "Open" button: turn the pasted text into a deck URL and show its preview.
  function openLink(e) {
    e.preventDefault();
    const url = parseLink(link);
    if (!url) return setLinkError("That doesn't look like a deck link.");
    onPreview(url);
  }

  return (
    <>
      {/* Title and "new deck" button */}
      <div className="spread">
        <h1>My decks</h1>
        <div className="row">
          <button className="btn btn-ghost" onClick={onFriends}>Friends</button>
          <button className="btn btn-amber" onClick={onNew}>+ New deck</button>
        </div>
      </div>

      {/* Paste a deck link (app link or raw deck URL) */}
      <form className="tile" onSubmit={openLink}>
        <h2>Open a shared deck</h2>
        <p className="muted">Got a deck link from a friend? Paste it here to preview, study, or clone the deck.</p>
        <div className="row">
          <input id="link" className="grow" placeholder="https://… or app link" value={link}
            onChange={(e) => { setLink(e.target.value); setLinkError(""); }} />
          <button className="btn">Open</button>
        </div>
        {linkError && <p style={{ color: "var(--coral-lip)", marginTop: 8 }}>{linkError}</p>}
      </form>

      {/* Loading / error / empty states */}
      {error && <ErrorBox onRetry={load}>Couldn't load your decks. {error}</ErrorBox>}
      {!error && decks === null && <Loading text="Loading your decks…" />}
      {decks?.length === 0 && <Empty title="No decks yet">Create your first deck to get started.</Empty>}

      {/* One tile per deck */}
      <div className="deck-grid">
        {decks?.map((d) => (
          <div key={d.url} className="tile deck-item">
            <div className="deck-info">
              <h2>{d.name}</h2>
              <p className="muted">
                {d.cardCount} card{d.cardCount === 1 ? "" : "s"}
                {d.isBasedOn && <> · <span className="badge badge-clone">Clone</span></>}
              </p>
              <p className="muted">Sharing settings are in Edit.</p>
            </div>
            <div className="deck-side">
              <div className="row">
                <button className="btn btn-ghost btn-small" onClick={() => onOpen(d.url)}>✎ Edit</button>
                <button className="btn btn-amber btn-small" disabled={d.cardCount === 0} onClick={() => onStudy(d.url)}>▶ Study</button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
