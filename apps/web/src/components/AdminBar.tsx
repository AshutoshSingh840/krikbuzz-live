import { useState } from 'react';

export function AdminBar({ visible, onSimulate }: { visible: boolean; onSimulate: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div id="admin" className="admin" hidden={!visible}>
      <span>Admin</span>
      <button
        id="simulate-btn" className="btn btn-sm btn-ghost" type="button" disabled={busy}
        onClick={async () => {
          setBusy(true);
          try { await onSimulate(); } finally { setBusy(false); }
        }}
      >
        Bowl next ball
      </button>
    </div>
  );
}
