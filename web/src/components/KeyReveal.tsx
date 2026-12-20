import { useEffect, useRef } from 'react';
import { KeyPattern, Perforations } from './KeyPattern';

/** Shown once, right after an account is created. */
export function KeyReveal(props: { accountId: string; invitePending: boolean; onInvite: () => void; onContinue: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <main className="reveal">
      <div className="reveal-print">
        <Perforations />
        <KeyPattern id={props.accountId} lit label="Your key pattern" />
        <Perforations />
      </div>
      <div className="reveal-text">
        <h1 ref={heading} tabIndex={-1}>
          This is you
        </h1>
        <p>
          This pattern is made from your key. Friends see the same one next to your name, and someone pretending to be
          you would have a different one.
        </p>
        {props.invitePending ? (
          <button className="primary big" onClick={props.onContinue}>
            Open your invite
          </button>
        ) : (
          <>
            <button className="primary big" onClick={props.onInvite}>
              Invite a friend
            </button>
            <button className="link" onClick={props.onContinue}>
              Skip for now
            </button>
          </>
        )}
      </div>
    </main>
  );
}
