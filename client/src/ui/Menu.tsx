import { OfflineFooter } from './OfflineFooter'
import { useState } from 'react'
import { cleanName, filterCodeInput, isRoomCode } from '../net/protocol'
import { hostGame, joinGame, leaveGame, sailAlone, useSession } from '../net/session'
import { setVessel, useVessel } from '../scene/boat/vessel'

const vesselArt = {
  sail: <>
    <path fill="#e9eff1" d="M39 3v30H16Q29 23 39 3Z" />
    <path fill="#77c8c5" d="m42 8 17 25H42Z" />
    <path fill="#d5ab79" d="m10 35 53-1-9 8H21Z" />
  </>,
  motor: <>
    <path fill="#82c6ce" d="m28 22 10-8 9 1 9 11H27Zm12-5-6 6h14l-5-6Z" fillRule="evenodd" />
    <path fill="#edf1ed" d="m9 26 26 1 29-4-9 10-39 3Z" />
    <path fill="#df966a" d="m16 36 39-3-6 5-29 1Z" />
  </>,
  ferry: <>
    <path fill="#e8e9df" d="M15 17h43v3h-3v12h-3V20H20v12h-3V20h-2Zm9-8h16v7H24Z" />
    <path fill="#7abac8" d="M26 11h5v3h-5Zm7 0h5v3h-5Z" />
    <path fill="#dab07d" d="m23 29 3-5h8l4 5v3H23Zm16 0 3-5h6l3 5v3H39Z" />
    <path fill="#86b9b4" d="m4 29 10 4h45l9-4-7 10H12Z" />
  </>,
  eclipse: <>
    <path fill="#eff1eb" d="M14 22h39l8 5H8Zm8-6h23l6 4H18Zm9-6h9l4 4H27Z" />
    <path fill="#81bfc9" d="m3 29 60-2-9 8H11Z" />
    <circle cx="58" cy="36" r="4" fill="#afe1e6" />
    <path fill="#efbc59" d="M48 36h5l2 2h11l-3 4H52l-4-3Z" />
  </>,
}

export function Menu({ onLearn, hidden = false }: { onLearn: () => void; hidden?: boolean }) {
  const session = useSession()
  const vessel = useVessel()
  const [name, setName] = useState(session.name)
  const [code, setCode] = useState('')
  const connecting = session.phase === 'connecting'
  const joining = connecting && session.role === 'guest'
  const hosting = connecting && session.role === 'host'

  return (
    <div className="menu" hidden={hidden}>
      <div className="menu-sky" />
      <div className="menu-stack">
      <div className="menu-card">
        <p className="menu-kicker">Sailing and docking</p>
        <h1>Lake Windermere</h1>
        <p className="menu-lead">Sail on your own, or share the lake with a four-character code.</p>

        <div className="menu-vessel" role="radiogroup" aria-label="Boat">
          {([['sail', 'Sailboat'], ['motor', 'Motorboat'], ['ferry', 'Vehicle ferry'],
            ['eclipse', 'M/Y Eclipse + Triton 3300/6']] as const).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={vessel === kind}
              className={vessel === kind ? 'on' : ''}
              disabled={connecting}
              onClick={() => setVessel(kind)}
            >
              <svg aria-hidden="true" viewBox="0 0 72 46">{vesselArt[kind]}</svg>
              {label}
            </button>
          ))}
        </div>

        <label className="menu-field">
          <span>Your name</span>
          <input
            value={name}
            maxLength={16}
            autoComplete="nickname"
            enterKeyHint="done"
            disabled={connecting}
            placeholder="Sailor"
            onChange={(event) => setName(cleanName(event.target.value))}
          />
        </label>

        {session.notice && <p className="menu-notice" role="status">{session.notice}</p>}
        {session.error && <p className="menu-error" role="alert">{session.error}</p>}

        <button
          type="button"
          className="menu-go"
          disabled={connecting}
          onClick={() => sailAlone(name)}
        >
          Sail alone
        </button>

        <div className="menu-or">or a room</div>

        <button
          type="button"
          className="menu-choice"
          disabled={connecting}
          onClick={() => void hostGame(name)}
        >
          {hosting ? `Opening ${session.code}` : 'Host a room'}
        </button>

        <form
          className="menu-join"
          onSubmit={(event) => {
            event.preventDefault()
            if (connecting || !isRoomCode(code)) return
            void joinGame(name, code)
          }}
        >
          <label className="menu-field menu-code">
            <span>Room code</span>
            <input
              value={code}
              maxLength={4}
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              disabled={connecting}
              placeholder="ABCD"
              aria-label="Room code"
              onChange={(event) => setCode(filterCodeInput(event.target.value))}
            />
          </label>
          <button type="submit" className="menu-choice" disabled={connecting || !isRoomCode(code)}>
            {joining ? 'Joining' : 'Join'}
          </button>
        </form>

        {connecting && (
          <button type="button" className="menu-quiet" onClick={() => void leaveGame()}>
            Cancel
          </button>
        )}

        <p className="menu-foot">
          The host keeps the room. Each sailor steers their own boat.
        </p>
        <OfflineFooter disabled={connecting} />
      </div>
      <button type="button" className="menu-learn" disabled={connecting} onClick={onLearn}>
        Learn to Sail! ⛵️
      </button>
      </div>
    </div>
  )
}
