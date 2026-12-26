import { Fragment, RefObject, useCallback, useEffect, useRef, useState } from 'react';
import type { ClientEvent, Contact, Message, ObscuraClient } from '@obscura/core';
import { fold, formatDuration, MAX_FILE_BYTES, SearchHit } from '@obscura/core';
import { clock, dayLabel, fadesIn, formatBytes, INLINE_AUDIO, INLINE_IMAGE, INLINE_VIDEO, listTime, previewText, reactionName, summary } from '../format';
import type { Prefs } from '../prefs';
import { useInstall } from '../pwa';
import { syncNotifications } from '../notify';
import { Alert, Back, Check, CheckCheck, Clock, Close, Dots, SearchIcon, File as FileIcon, Gear, Lock, Mic, More, Paperclip, Send, Shield, ShieldCheck, Shutter, Timer } from './Icons';
import { canRecord, VoicePlayer, VoiceRecorder } from './Voice';
import { colourClass, KeyPattern, Perforations } from './KeyPattern';
import { AddContactModal, ChatOptionsModal, DisplayModal, InspectorModal, InviteModal, MessageModal, NewChatModal, SafetyModal, SecurityModal } from './Modals';

type ModalState =
  | { kind: 'new' }
  | { kind: 'invite' }
  | { kind: 'add'; link?: string }
  | { kind: 'security' }
  | { kind: 'display' }
  | { kind: 'options'; contact: Contact }
  | { kind: 'safety'; contact: Contact }
  | { kind: 'message'; message: Message; contact: Contact }
  | { kind: 'inspect'; message: Message; contact: Contact }
  | null;

export function Messenger(props: {
  client: ObscuraClient;
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  startWithInvite: boolean;
  pendingInvite: string | null;
  clearInvite: () => void;
  onLock: () => void;
  onDestroyed: () => void;
}) {
  const { client, prefs } = props;
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [latest, setLatest] = useState<Record<string, Message | undefined>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [online, setOnline] = useState(client.online);
  const [modal, setModalState] = useState<ModalState>(() => (props.startWithInvite ? { kind: 'invite' } : null));
  const [replyId, setReplyId] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const sidebar = useRef<HTMLElement>(null);
  const compactList = useCompact(sidebar, prefs.size);
  const activeRef = useRef<string | null>(null);
  const contactsRef = useRef<Contact[]>([]);
  const opener = useRef<HTMLElement | null>(null);
  const modalOpen = useRef(modal !== null);
  activeRef.current = activeId;
  contactsRef.current = contacts;

  // Remember what opened the first dialog in a chain, so focus can return to it.
  const setModal = useCallback((m: ModalState) => {
    if (m && !modalOpen.current) opener.current = document.activeElement as HTMLElement | null;
    modalOpen.current = m !== null;
    setModalState(m);
  }, []);
  const closeModal = useCallback(() => {
    setModal(null);
    setTimeout(() => opener.current?.isConnected && opener.current.focus());
  }, [setModal]);

  const refreshLatest = useCallback(
    async (id: string) => {
      const last = (await client.messages(id)).at(-1);
      setLatest((l) => ({ ...l, [id]: last }));
    },
    [client],
  );
  const refreshContacts = useCallback(async () => setContacts(await client.contacts()), [client]);
  const refreshMessages = useCallback(async () => {
    const id = activeRef.current;
    const list = id ? await client.messages(id) : [];
    if (id === activeRef.current) setMessages(list);
  }, [client]);

  useEffect(() => {
    let live = true;
    const ignoreLocked = () => undefined; // the vault may close while a read is in flight
    void refreshContacts().catch(ignoreLocked);
    void client.contacts().then((all) => Promise.all(all.map((c) => refreshLatest(c.id)))).catch(ignoreLocked);
    if (client.online) void syncNotifications(client);
    const off = client.on((e: ClientEvent) => {
      if (!live) return;
      if (e.type === 'connection') {
        setOnline(e.state === 'online');
        if (e.state === 'online') void syncNotifications(client);
      }
      if (e.type === 'contact') void refreshContacts().catch(ignoreLocked);
      if (e.type === 'error') setToast(e.error);
      if (e.type === 'reaction') {
        setAnnouncement(`${contactsRef.current.find((c) => c.id === e.contactId)?.name ?? 'A contact'} reacted with ${reactionName(e.emoji)}`);
      }
      if (e.type === 'message' || e.type === 'message-updated' || e.type === 'messages-removed') {
        void refreshLatest(e.contactId).catch(ignoreLocked);
        if (e.contactId === activeRef.current) {
          void refreshMessages().catch(ignoreLocked);
          if (e.type === 'message' && e.message.dir === 'in' && document.visibilityState === 'visible') void client.markRead(e.contactId);
        } else if (e.type === 'message' && e.message.dir === 'in') {
          setAnnouncement(`New message from ${contactsRef.current.find((c) => c.id === e.contactId)?.name ?? 'a new contact'}, ${clock(e.message.ts)}`);
        }
      }
    });
    setOnline(client.online); // it may have connected between first render and this subscription
    return () => {
      live = false;
      off();
    };
  }, [client, refreshContacts, refreshLatest, refreshMessages]);

  useEffect(() => {
    if (props.pendingInvite) {
      setModal({ kind: 'add', link: props.pendingInvite });
      props.clearInvite();
    }
  }, [props.pendingInvite]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setMessages([]);
    setReplyId(null);
    void refreshMessages().catch(() => undefined);
    if (activeId) void client.markRead(activeId);
  }, [activeId, client, refreshMessages]);

  // Messages that arrived while the tab was hidden count as read once it is looked at again.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && activeRef.current) void client.markRead(activeRef.current);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [client]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const active = contacts.find((c) => c.id === activeId) ?? null;
  const current = (c: Contact) => contacts.find((x) => x.id === c.id) ?? c;

  // Run again when messages change, so results never show something deleted or faded.
  useEffect(() => {
    if (!query.trim()) return setHits(null);
    let live = true;
    const t = setTimeout(() => void client.search(query).then((h) => live && setHits(h)).catch(() => undefined), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query, latest, client]);

  function closeSearch() {
    setSearching(false);
    setQuery('');
    setTimeout(() => document.getElementById('open-search')?.focus());
  }

  function leaveChat() {
    const id = activeId;
    setActiveId(null);
    setTimeout(() => document.getElementById(`chat-${id}`)?.focus());
  }

  return (
    <main className={`app ${active ? 'has-chat' : ''}`}>
      <section aria-label="Your chats" className={`sidebar ${compactList ? 'compact' : ''}`} ref={sidebar}>
        <header className="me">
          <div>
            <h1 className="wordmark">Obscura</h1>
            <p className={`status ${online ? 'on' : ''}`}>
              {client.name}, <span role="status">{online ? 'connected' : 'connecting…'}</span>
            </p>
          </div>
          <button id="open-search" className="icon" onClick={() => (setSearching(true), setTimeout(() => searchBox.current?.focus()))} aria-label="Search messages" aria-expanded={searching}>
            <SearchIcon />
          </button>
          <button className="icon" onClick={props.onLock} aria-label="Lock now" title="Lock now (wipes keys from memory)">
            <Lock size={24} />
          </button>
        </header>
        {searching && (
          <div className="search-bar" role="search">
            <input
              ref={searchBox}
              type="search"
              aria-label="Search all chats"
              placeholder="Search all chats"
              value={query}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && closeSearch()}
            />
            <button className="icon" onClick={closeSearch} aria-label="Close search">
              <Close />
            </button>
          </div>
        )}
        <p className="sr-only" role="status">
          {hits && (hits.length ? `${hits.length === 100 ? 'At least 100' : hits.length} ${hits.length === 1 ? 'message' : 'messages'} found` : 'No messages found')}
        </p>
        {hits ? (
          <nav className="strips results" aria-label="Search results">
            {hits.length === 0 && (
              <div className="empty">
                <h2>Nothing found</h2>
                <p>Search looks only at messages on this device. It never leaves it.</p>
              </div>
            )}
            <ul>
              {hits.map((h) => {
                const c = contacts.find((x) => x.id === h.contactId);
                return (
                  <li key={h.message.id}>
                    <button
                      className={`result ${colourClass(h.contactId)}`}
                      onClick={() => {
                        setFocusId(h.message.id);
                        setActiveId(h.contactId);
                      }}
                    >
                      <KeyPattern id={h.contactId} lit />
                      <span className="result-body">
                        <span className="result-top">
                          <b>{c?.name ?? 'Contact'}</b>
                          <span>{listTime(h.message.ts)}</span>
                        </span>
                        <span className="result-text">
                          {h.message.dir === 'out' && 'You: '}
                          <Highlight text={h.message.text ?? h.message.file?.name ?? ''} query={query} />
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>
        ) : (
        <nav className="strips" aria-label="Chats">
          {contacts.length === 0 && (
            <div className="empty">
              <h2>No chats yet</h2>
              <p>Press New chat to invite someone, or to open an invite they sent you.</p>
            </div>
          )}
          <ul>
            {contacts.map((c, i) => (
              <li key={c.id}>
                <Strip contact={c} last={latest[c.id]} hidePreview={prefs.hidePreviews} active={c.id === activeId} big={i === 0 && c.unread > 0} onOpen={() => setActiveId(c.id)} />
              </li>
            ))}
          </ul>
        </nav>
        )}
        <InstallBanner />
        <div className="dock">
          <button onClick={() => setModal({ kind: 'security' })}>
            <Shield size={24} /> Security
          </button>
          <button className="new-chat" onClick={() => setModal({ kind: 'new' })}>
            <span className="shutter">
              <Shutter size={38} />
            </span>
            New chat
          </button>
          <button onClick={() => setModal({ kind: 'display' })}>
            <Gear size={24} /> Display
          </button>
        </div>
      </section>

      <section aria-label="Conversation" className={`chat ${active ? colourClass(active.id) : ''}`}>
        {active ? (
          <Chat
            key={active.id}
            client={client}
            contact={active}
            messages={messages}
            prefs={prefs}
            replyId={replyId}
            focusId={focusId}
            onFocused={() => setFocusId(null)}
            onCancelReply={() => setReplyId(null)}
            onBack={leaveChat}
            onOptions={() => setModal({ kind: 'options', contact: active })}
            onSafety={() => setModal({ kind: 'safety', contact: active })}
            onMessage={(m) => setModal({ kind: 'message', message: m, contact: active })}
            onToast={setToast}
          />
        ) : (
          <div className="placeholder">
            <KeyPattern id={client.accountId} lit label="Your key pattern" />
            <h2>Pick a chat</h2>
            <p>Only the people in a chat can read it. This is your own pattern, made from your key.</p>
          </div>
        )}
      </section>

      {modal?.kind === 'new' && <NewChatModal onClose={closeModal} onInvite={() => setModal({ kind: 'invite' })} onAdd={() => setModal({ kind: 'add' })} />}
      {modal?.kind === 'invite' && <InviteModal client={client} onClose={closeModal} />}
      {modal?.kind === 'add' && (
        <AddContactModal
          client={client}
          initialLink={modal.link}
          onClose={closeModal}
          onAdded={(c) => {
            setModal(null); // the chat that opens takes focus itself
            void refreshContacts();
            setActiveId(c.id);
          }}
        />
      )}
      {modal?.kind === 'security' && <SecurityModal client={client} onClose={closeModal} onDestroyed={props.onDestroyed} />}
      {modal?.kind === 'display' && <DisplayModal client={client} prefs={prefs} setPrefs={props.setPrefs} onClose={closeModal} />}
      {modal?.kind === 'options' && (
        <ChatOptionsModal client={client} contact={current(modal.contact)} onClose={closeModal} onSafety={() => setModal({ kind: 'safety', contact: modal.contact })} onToast={setToast} />
      )}
      {modal?.kind === 'safety' && <SafetyModal client={client} contact={current(modal.contact)} onClose={closeModal} />}
      {modal?.kind === 'message' && (
        <MessageModal
          client={client}
          message={modal.message}
          contact={modal.contact}
          onClose={closeModal}
          onReply={() => {
            setModal(null); // focus goes to the message box, not back to the menu button
            setReplyId(modal.message.id);
          }}
          onInspect={() => setModal({ kind: 'inspect', message: modal.message, contact: modal.contact })}
          onToast={setToast}
        />
      )}
      {modal?.kind === 'inspect' && <InspectorModal client={client} message={modal.message} contact={modal.contact} onClose={closeModal} />}
      <div className="sr-only" role="status">
        {announcement}
      </div>
      <div role="status">
        {toast && (
          <button className="toast" onClick={() => setToast(null)} title="Dismiss">
            {toast}
          </button>
        )}
      </div>
    </main>
  );
}

/** The text around the first match, with every search word marked. Plain React text: never HTML. */
/** A quiet offer to install the app, shown until it is used or turned down. */
function InstallBanner() {
  const install = useInstall();
  if (!install.suggest) return null;
  // The banner disappears with the button that had focus: hand focus to something that stays.
  const settle = () => setTimeout(() => document.querySelector<HTMLElement>('.dock .new-chat')?.focus());
  return (
    <aside className="install" aria-labelledby="install-title">
      <p>
        <b id="install-title">Install Obscura</b>
        <span>Opens like an app and starts without the network. Your chats stay encrypted on this device.</span>
      </p>
      <div>
        <button className="primary" onClick={() => void install.install().then(settle)}>
          Install
        </button>
        <button onClick={() => (install.dismiss(), settle())}>Not now</button>
      </div>
    </aside>
  );
}

/** "online" or "typing…", only when both people share their status. Announced politely to screen readers. */
function PresenceLine(props: { client: ObscuraClient; contactId: string; name: string }) {
  const { client, contactId } = props;
  const [p, setP] = useState(() => client.presence(contactId));
  useEffect(() => {
    setP(client.presence(contactId));
    const off = client.on((e) => e.type === 'presence' && e.contactId === contactId && setP(e.presence));
    // Statuses expire on their own when signals stop arriving.
    const t = setInterval(() => setP((old) => {
      const now = client.presence(contactId);
      return now.online === old.online && now.typing === old.typing ? old : now;
    }), 1000);
    return () => {
      off();
      clearInterval(t);
    };
  }, [client, contactId]);
  const word = p.typing ? 'typing' : p.online ? 'online' : '';
  return (
    <p className={`presence ${word}`} role="status">
      {word && <span className="sr-only">{props.name} is </span>}
      {word === 'typing' ? (
        <>
          typing<span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>
        </>
      ) : (
        word
      )}
    </p>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const chars = [...text];
  const folded = [...fold(text)];
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const marked = new Array(chars.length).fill(false);
  let first = chars.length;
  const hay = folded.join('');
  for (const t of terms) {
    const len = [...t].length;
    for (let i = hay.indexOf(t); i !== -1; i = hay.indexOf(t, i + t.length)) {
      const at = [...hay.slice(0, i)].length; // code units to characters
      first = Math.min(first, at);
      for (let k = at; k < at + len; k++) marked[k] = true;
    }
  }
  const start = first > 40 ? first - 30 : 0;
  const parts: { s: string; m: boolean }[] = [];
  for (let i = start; i < Math.min(chars.length, start + 160); i++) {
    const last = parts.at(-1);
    if (last && last.m === marked[i]) last.s += chars[i];
    else parts.push({ s: chars[i], m: marked[i] });
  }
  return (
    <>
      {start > 0 && '…'}
      {parts.map((p, i) => (p.m ? <mark key={i}>{p.s}</mark> : <Fragment key={i}>{p.s}</Fragment>))}
      {start + 160 < chars.length && '…'}
    </>
  );
}

/** One chat in the list: dark film when read, lit in the contact's colour when there is something new. */
function Strip(props: { contact: Contact; last?: Message; hidePreview: boolean; active: boolean; big: boolean; onOpen: () => void }) {
  const { contact: c, last } = props;
  const lit = c.unread > 0 && !props.active;
  const preview = c.blocked ? 'Blocked' : !last ? 'No messages yet' : props.hidePreview ? 'Preview hidden' : previewText(last);
  return (
    <button
      id={`chat-${c.id}`}
      className={`strip ${colourClass(c.id)} ${lit ? 'lit' : ''} ${props.active ? 'active' : ''} ${props.big && lit ? 'hero' : ''}`}
      aria-current={props.active ? 'true' : undefined}
      onClick={props.onOpen}
    >
      <KeyPattern id={c.id} lit={lit} />
      <span className="strip-body">
        <Perforations />
        <span className="strip-main">
          <span className="strip-text">
            <span className="strip-name">
              {c.name}
              {c.verified && (
                <>
                  <ShieldCheck size={18} />
                  <span className="sr-only">, verified</span>
                </>
              )}
            </span>
            <span className="strip-preview">
              <span className="sr-only">. </span>
              {preview}
            </span>
          </span>
          <span className="strip-side">
            <span className="sr-only">. </span>
            {last && <span>{listTime(last.ts)}</span>}
            {lit && (
              <span className="count">
                {c.unread}
                <span className="sr-only"> unread</span>
              </span>
            )}
          </span>
        </span>
        <Perforations />
      </span>
    </button>
  );
}

function Chat(props: {
  client: ObscuraClient;
  contact: Contact;
  messages: Message[];
  prefs: Prefs;
  replyId: string | null;
  focusId: string | null;
  onFocused: () => void;
  onCancelReply: () => void;
  onBack: () => void;
  onOptions: () => void;
  onSafety: () => void;
  onMessage: (m: Message) => void;
  onToast: (s: string) => void;
}) {
  const { client, contact, messages } = props;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [drag, setDrag] = useState(false);
  const [recording, setRecording] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const micButton = useRef<HTMLButtonElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const compact = useCompact(pane, props.prefs.size);
  const now = useNow(messages);
  const closed = contact.blocked || !contact.accessKey;

  // Start typing straight away on a computer; on a phone, do not pop the keyboard up.
  useEffect(() => {
    const phone = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
    (phone || closed ? heading.current : composer.current)?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Looked up live, so a reply to something that has since been deleted or has faded is dropped.
  const replying = messages.find((m) => m.id === props.replyId && !m.deleted);
  useEffect(() => {
    if (!props.replyId) return;
    const t = setTimeout(() => composer.current?.focus()); // after the dialog has let go of focus
    return () => clearTimeout(t);
  }, [props.replyId]);

  function cancelReply() {
    props.onCancelReply();
    composer.current?.focus();
  }

  function jumpTo(id: string) {
    const el = document.getElementById(`msg-${id}`);
    if (!el) return;
    stick.current = false;
    el.scrollIntoView({ block: 'center' });
    el.focus({ preventScroll: true });
    el.classList.remove('flash');
    void el.offsetWidth; // restart the animation
    el.classList.add('flash');
  }

  // Opened from a search result: go to that message once it has loaded.
  const target = props.focusId && messages.some((m) => m.id === props.focusId) ? props.focusId : null;
  useEffect(() => {
    if (!target) return;
    const f = requestAnimationFrame(() => {
      jumpTo(target);
      props.onFocused();
    });
    return () => cancelAnimationFrame(f);
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stay at the newest message while photos decode and text resizes, but do not
  // pull someone down who has scrolled up to read.
  useEffect(() => {
    const box = scroller.current!;
    const toEnd = () => stick.current && box.scrollTo({ top: box.scrollHeight });
    const watch = new ResizeObserver(toEnd);
    watch.observe(box);
    watch.observe(list.current!);
    return () => watch.disconnect();
  }, []);

  const newest = messages.at(-1);
  useEffect(() => {
    if (newest?.dir !== 'out') return;
    stick.current = true;
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [newest?.id, newest?.dir]);

  useEffect(() => {
    const t = composer.current;
    if (!t) return;
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + 3}px`;
  }, [text, props.prefs.size]);

  async function send() {
    const t = text.trim();
    if (!t || sending) return;
    const re = replying?.id;
    setText('');
    client.stopTyping(contact.id);
    props.onCancelReply();
    setSending(true);
    try {
      await client.sendText(contact.id, t, re);
    } catch (e) {
      props.onToast((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function sendFiles(files: FileList | File[]) {
    let re = replying?.id;
    props.onCancelReply();
    for (const f of Array.from(files)) {
      if (f.size > MAX_FILE_BYTES) {
        props.onToast(`${f.name} is larger than 100 MB`);
        continue;
      }
      setSending(true);
      try {
        await client.sendFile(contact.id, new Uint8Array(await f.arrayBuffer()), f.name, f.type, re);
        re = undefined; // only the first file is the reply
      } catch (e) {
        props.onToast((e as Error).message);
      } finally {
        setSending(false);
      }
    }
  }

  async function sendVoice(clip: { data: Uint8Array; name: string; mime: string; duration: number; wave: number[] }) {
    const re = replying?.id;
    setRecording(false);
    props.onCancelReply();
    setSending(true);
    try {
      await client.sendFile(contact.id, clip.data, clip.name, clip.mime, re, { duration: clip.duration, wave: clip.wave });
    } catch (e) {
      props.onToast((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      ref={pane}
      className={`chat-inner ${drag ? 'drag' : ''} ${compact ? 'compact' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        if (e.dataTransfer.files.length && !closed) void sendFiles(e.dataTransfer.files);
      }}
    >
      <header className="chat-head">
        <KeyPattern id={contact.id} lit />
        <div className="strip-body">
          <Perforations />
          <div className="chat-head-main">
            <div className="chat-title">
              <h1 ref={heading} tabIndex={-1}>
                {contact.name}
              </h1>
              <PresenceLine client={client} contactId={contact.id} name={contact.name} />
              <button className="verify" onClick={props.onSafety}>
                {contact.verified ? (
                  <>
                    <ShieldCheck size={18} /> Verified
                  </>
                ) : (
                  <>
                    <Shield size={18} /> Verify safety number
                  </>
                )}
              </button>
            </div>
            <button className="icon back" onClick={props.onBack} aria-label="Back to chats">
              <Back size={28} />
            </button>
            <button className="icon" onClick={props.onOptions} aria-label="Chat options">
              <More size={26} />
            </button>
          </div>
          <Perforations />
        </div>
      </header>

      <div
        className="messages"
        ref={scroller}
        role="log"
        aria-label={`Messages with ${contact.name}`}
        aria-relevant="additions"
        tabIndex={0}
        onScroll={(e) => {
          const b = e.currentTarget;
          // Content growing below also moves us away from the end; only an upward scroll means "let me read".
          if (b.scrollHeight - b.scrollTop - b.clientHeight < 80) stick.current = true;
          else if (b.scrollTop < lastTop.current) stick.current = false;
          lastTop.current = b.scrollTop;
        }}
      >
        <div className="message-list" ref={list}>
        <p className="system-msg">
          <Lock size={16} /> Only you and {contact.name} can read this chat
        </p>
        {messages.map((m, i) => (
          <Fragment key={m.id}>
            {(i === 0 || dayLabel(messages[i - 1].ts) !== dayLabel(m.ts)) && <p className="day">{dayLabel(m.ts)}</p>}
            {m.dir === 'system' ? (
              <p className="system-msg">
                <Timer size={16} /> {m.text}
              </p>
            ) : (
              <Bubble client={client} message={m} from={contact.name} now={now} words={props.prefs.statusWords} quoted={m.replyTo ? messages.find((x) => x.id === m.replyTo) ?? null : undefined} onJump={jumpTo} onMenu={() => props.onMessage(m)} />
            )}
          </Fragment>
        ))}
        </div>
      </div>

      <footer className="composer">
        {contact.timer > 0 && (
          <p className="timer-note">
            <Timer size={16} /> New messages fade after {formatDuration(contact.timer)}
          </p>
        )}
        {replying && (
          <div className="replying">
            <div className="quote">
              <b>Replying to {replying.dir === 'out' ? 'yourself' : contact.name}</b>
              <span>{summary(replying)}</span>
            </div>
            <button className="icon" onClick={cancelReply} aria-label="Cancel reply">
              <Close />
            </button>
          </div>
        )}
        {recording && (
          <VoiceRecorder
            onDone={(clip) => void sendVoice(clip)}
            onCancel={(why) => {
              setRecording(false);
              if (why) props.onToast(why);
              setTimeout(() => micButton.current?.focus());
            }}
          />
        )}
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => e.target.files && void sendFiles(e.target.files).then(() => (e.target.value = ''))} />
        {!recording && (
          <>
        <button className="icon" onClick={() => fileInput.current?.click()} aria-label="Attach photo, video or file" disabled={closed}>
          <Paperclip size={26} />
        </button>
        <div className="composer-field">
          <textarea
            ref={composer}
            rows={1}
            aria-label={`Message ${contact.name}`}
            placeholder={contact.blocked ? 'You blocked this contact' : contact.accessKey ? 'Message' : 'Waiting for them to share their invite'}
            value={text}
            disabled={closed}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value.trim()) client.typing(contact.id);
              else client.stopTyping(contact.id);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && replying) cancelReply();
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
          />
        </div>
        {text.trim() || !canRecord() ? (
          <button className="shutter send" onClick={send} disabled={!text.trim() || sending} aria-label="Send">
            <Send size={26} />
          </button>
        ) : (
          <button ref={micButton} className="shutter send" onClick={() => setRecording(true)} disabled={closed || sending} aria-label="Record a voice message">
            <Mic />
          </button>
        )}
          </>
        )}
      </footer>
    </div>
  );
}

/**
 * True when a pane fits only a few words per line at the current text size.
 * Measured here because Chromium does not re-check rem-based container queries
 * when the root font size changes after the element has been hidden once.
 */
function useCompact(ref: RefObject<HTMLElement | null>, size: number): boolean {
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const el = ref.current!;
    const measure = () => {
      if (el.clientWidth) setCompact(el.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize) < 19);
    };
    measure();
    const frame = requestAnimationFrame(measure); // the new root size is applied by a parent effect
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
    };
  }, [ref, size]);
  return compact;
}

/** Ticks only while something on screen is counting down. */
function useNow(messages: Message[]): number {
  const [now, setNow] = useState(Date.now);
  const soonest = Math.min(...messages.map((m) => m.expiresAt ?? Infinity));
  useEffect(() => {
    if (soonest === Infinity) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), soonest - Date.now() < 90_000 ? 1000 : 15_000);
    return () => clearInterval(t);
  }, [soonest, now > soonest - 90_000]);
  return now;
}

function Bubble(props: { client: ObscuraClient; message: Message; from: string; now: number; words: boolean; quoted?: Message | null; onJump: (id: string) => void; onMenu: () => void }) {
  const { message: m } = props;
  const [url, setUrl] = useState<string | null>(null);
  const fileId = m.file?.state === 'ready' ? m.file.fileId : null;
  const mime = m.file?.mime ?? '';
  const inline = INLINE_IMAGE.test(mime) || INLINE_VIDEO.test(mime) || INLINE_AUDIO.test(mime);

  useEffect(() => {
    if (!fileId) return;
    let u: string | null = null;
    let cancelled = false;
    void props.client
      .getFile(fileId)
      .then((data) => {
        if (!data || cancelled) return;
        // Decrypted bytes live only in memory as a blob: URL; revoked when the bubble unmounts.
        u = URL.createObjectURL(new Blob([data.slice().buffer], { type: inline ? mime : 'application/octet-stream' }));
        setUrl(u);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (u) URL.revokeObjectURL(u);
    };
  }, [fileId, mime, inline, props.client]);

  return (
    <div className={`bubble-row ${m.dir}`}>
      <div className={`bubble ${m.expiresAt ? 'fading' : ''} ${m.deleted ? 'deleted' : ''}`} id={`msg-${m.id}`} tabIndex={-1}>
        <span className="sr-only">{m.dir === 'out' ? 'You: ' : `${props.from}: `}</span>
        {props.quoted && (
          <button className="quote" onClick={() => props.onJump(props.quoted!.id)}>
            <span className="sr-only">In reply to </span>
            <b>{props.quoted.dir === 'out' ? 'You' : props.from}</b>
            <span>{summary(props.quoted)}</span>
          </button>
        )}
        {props.quoted === null && <div className="quote">Replying to a message that is no longer here</div>}
        {m.deleted && <div className="text">{m.dir === 'out' ? 'You deleted this message' : `${props.from} deleted this message`}</div>}
        {m.file && (
          <div className="attachment">
            {m.file.state === 'downloading' && <div>Downloading and decrypting {m.file.name}…</div>}
            {m.file.state === 'error' && <div className="failed">Could not download or verify {m.file.name}</div>}
            {url && INLINE_IMAGE.test(mime) && <img src={url} alt={`Photo: ${m.file.name}`} />}
            {url && INLINE_VIDEO.test(mime) && <video src={url} controls playsInline aria-label={`Video: ${m.file.name}`} />}
            {url && m.file.voice && <VoicePlayer url={url} voice={m.file.voice} from={m.dir === 'out' ? 'you' : props.from} />}
            {url && !m.file.voice && INLINE_AUDIO.test(mime) && <audio src={url} controls aria-label={`Audio: ${m.file.name}`} />}
            {url && !inline && (
              <a className="file" href={url} download={m.file.name}>
                <FileIcon /> <span>{m.file.name}</span> <em>{formatBytes(m.file.size)}</em>
              </a>
            )}
          </div>
        )}
        {m.text && <div className="text">{m.text}</div>}
        <div className="meta">
          <button className="msg-menu" onClick={props.onMenu} aria-label={`Options for message at ${clock(m.ts)}`}>
            <Dots />
          </button>
          {m.expiresAt && (
            <span className="fades">
              <Timer size={16} /> {fadesIn(m.expiresAt, props.now)}
            </span>
          )}
          <span>
            {clock(m.ts)}
            {m.dir === 'out' && m.status && !m.deleted && props.words ? ',' : ''}
          </span>
          {m.dir === 'out' && m.status && !m.deleted && <Status status={m.status} words={props.words} />}
        </div>
        {(m.reactions?.me || m.reactions?.them) && (
          <div className="reactions">
            {m.reactions.them && (
              <span role="img" aria-label={`${props.from} reacted with ${reactionName(m.reactions.them)}`}>
                {m.reactions.them}
              </span>
            )}
            {m.reactions.me && (
              <span role="img" className="mine" aria-label={`You reacted with ${reactionName(m.reactions.me)}`}>
                {m.reactions.me}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const STATUS = {
  sending: { word: 'sending', Icon: Clock },
  sent: { word: 'sent', Icon: Check },
  delivered: { word: 'delivered', Icon: CheckCheck },
  read: { word: 'read', Icon: CheckCheck },
  failed: { word: 'not sent', Icon: Alert },
};

function Status({ status, words }: { status: NonNullable<Message['status']>; words: boolean }) {
  const { word, Icon } = STATUS[status];
  const failed = status === 'failed';
  return (
    <span className={`msg-status ${status}`} title={word}>
      {(!words || failed) && <Icon size={18} />}
      <span className={words || failed ? '' : 'sr-only'}>{word}</span>
    </span>
  );
}
