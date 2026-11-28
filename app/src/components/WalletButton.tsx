"use client";

/**
 * Top-right wallet button, in the style of Uniswap's "Connect":
 * - disconnected: a "Connect" pill that opens a wallet picker listing the installed wallets;
 * - connected: the wallet's icon with "Flat N · abcd…wxyz" and a menu (copy address, disconnect).
 * Only the connected visitor's own address is ever shown.
 */

import { useEffect, useRef, useState } from "react";
import {
  ConnectedWallet,
  WalletOption,
  listWallets,
  rememberWallet,
  rememberedWallet,
  shortAddress,
  subscribeWallets,
} from "@/lib/wallets";

export default function WalletButton(props: {
  wallet: ConnectedWallet | null;
  onChange: (w: ConnectedWallet | null) => void;
  /** e.g. "Flat 6" when the connected wallet owns a flat in this building. */
  flatLabel: string | null;
  /** Bumped by the page to open the picker (e.g. when voting needs a wallet). */
  openRequest: number;
  /** Shown at the top of the picker when the page opened it. */
  hint: string | null;
}) {
  const { wallet, onChange, flatLabel, openRequest, hint } = props;
  const [options, setOptions] = useState<WalletOption[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [connecting, setConnecting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const triedSilent = useRef(false);

  // Keep the list of installed wallets current (wallets can register after page load).
  useEffect(() => {
    const update = () => setOptions(listWallets());
    const unsubscribe = subscribeWallets(update);
    const first = setTimeout(update, 0);
    const late = setTimeout(update, 1000); // legacy providers may inject a little later
    return () => {
      unsubscribe();
      clearTimeout(first);
      clearTimeout(late);
    };
  }, []);

  // Reconnect silently to the wallet used last time, if the user approved this site before.
  useEffect(() => {
    if (wallet || triedSilent.current) return;
    const name = rememberedWallet();
    const option = name ? options.find((o) => o.name === name) : undefined;
    if (!option) return;
    triedSilent.current = true;
    option
      .connect(true)
      .then((w) => w && onChange(w))
      .catch(() => {});
  }, [options, wallet, onChange]);

  // Follow account switches / disconnects made inside the wallet.
  useEffect(() => {
    if (!wallet) return;
    return wallet.onChange((pk) => {
      if (!pk) {
        rememberWallet(null);
        onChange(null);
      } else if (!pk.equals(wallet.publicKey)) {
        onChange({ ...wallet, publicKey: pk });
      }
    });
  }, [wallet, onChange]);

  // The page asks to open the picker.
  useEffect(() => {
    if (openRequest > 0) {
      const t = setTimeout(() => {
        setError("");
        setPickerOpen(true);
      }, 0);
      return () => clearTimeout(t);
    }
  }, [openRequest]);

  // Escape closes the picker or the menu, and focus returns to the button.
  useEffect(() => {
    if (!pickerOpen && !menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPickerOpen(false);
        setMenuOpen(false);
        buttonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pickerOpen, menuOpen]);

  async function connect(option: WalletOption) {
    setConnecting(option.name);
    setError("");
    try {
      const w = await option.connect(false);
      if (!w) throw new Error("The wallet did not share an account.");
      rememberWallet(w.name);
      onChange(w);
      setPickerOpen(false);
      buttonRef.current?.focus();
    } catch (e) {
      setError(String((e as Error)?.message ?? e) || "Connection was cancelled.");
    } finally {
      setConnecting(null);
    }
  }

  async function disconnect() {
    setMenuOpen(false);
    rememberWallet(null);
    try {
      await wallet?.disconnect();
    } catch {
      /* the wallet may already be disconnected */
    }
    onChange(null);
    buttonRef.current?.focus();
  }

  async function copy() {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet.publicKey.toBase58());
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    <div className="relative">
      {wallet ? (
        <button
          ref={buttonRef}
          onClick={() => setMenuOpen((o) => !o)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          className="flex items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-3 text-sm font-semibold text-slate-800 shadow-sm hover:bg-slate-50"
        >
          <WalletIcon name={wallet.name} icon={wallet.icon} size={26} />
          <span>
            {flatLabel ?? "Not a resident"} · <span className="font-mono">{shortAddress(wallet.publicKey)}</span>
          </span>
        </button>
      ) : (
        <button
          ref={buttonRef}
          onClick={() => {
            setError("");
            setPickerOpen(true);
          }}
          className="rounded-full bg-emerald-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800"
        >
          Connect
        </button>
      )}

      {menuOpen && wallet && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} aria-hidden="true" />
          <div
            role="menu"
            className="absolute right-0 z-40 mt-2 w-72 rounded-2xl border border-slate-200 bg-white p-3 text-sm shadow-xl"
          >
            <div className="flex items-center gap-3">
              <WalletIcon name={wallet.name} icon={wallet.icon} size={36} />
              <div className="min-w-0">
                <p className="font-semibold">{flatLabel ?? "Not a resident of this building"}</p>
                <p className="truncate font-mono text-xs text-slate-500">{shortAddress(wallet.publicKey)} · {wallet.name}</p>
              </div>
            </div>
            <p className="mt-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
              Votes for your flat are signed in your wallet. Keep it on <b>Devnet</b> (test network).
            </p>
            <div className="mt-3 flex gap-2">
              <button role="menuitem" onClick={copy} className="flex-1 rounded-lg border border-slate-200 px-3 py-2 font-medium hover:bg-slate-50">
                {copied ? "Copied ✓" : "Copy address"}
              </button>
              <button
                role="menuitem"
                onClick={disconnect}
                className="flex-1 rounded-lg border border-red-200 px-3 py-2 font-medium text-red-700 hover:bg-red-50"
              >
                Disconnect
              </button>
            </div>
          </div>
        </>
      )}

      {pickerOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setPickerOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-picker-title"
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 id="wallet-picker-title" className="text-lg font-bold">
                Connect a wallet
              </h2>
              <button onClick={() => setPickerOpen(false)} aria-label="Close" className="text-xl leading-none text-slate-400 hover:text-slate-700">
                ×
              </button>
            </div>
            {hint && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{hint}</p>}

            {options.length > 0 ? (
              <ul className="mt-4 space-y-2">
                {options.map((o) => (
                  <li key={o.name}>
                    <button
                      onClick={() => connect(o)}
                      disabled={!!connecting}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left hover:border-emerald-600 hover:bg-emerald-50 disabled:opacity-50"
                    >
                      <WalletIcon name={o.name} icon={o.icon} size={32} />
                      <span className="flex-1 font-semibold">{o.name}</span>
                      <span className="text-xs text-slate-500">{connecting === o.name ? "Check your wallet…" : "Detected"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-4 rounded-xl border border-slate-200 p-4 text-sm text-slate-600">
                <p>No Solana wallet was found in this browser.</p>
                <a
                  href="https://phantom.app/download"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-block rounded-lg bg-violet-700 px-3 py-2 font-semibold text-white hover:bg-violet-800"
                >
                  Install Phantom
                </a>
                <p className="mt-2 text-xs">After installing, set it to Devnet and reload this page.</p>
              </div>
            )}

            {error && <p className="mt-3 text-sm font-medium text-red-700">{error}</p>}
            <p className="mt-4 text-xs text-slate-500">
              Connecting shares only your public address. This app never sees your private key; you approve every
              vote in your wallet.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function WalletIcon({ name, icon, size }: { name: string; icon: string; size: number }) {
  if (icon)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon} alt="" width={size} height={size} className="rounded-full" />;
  return (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-violet-100 font-bold text-violet-800"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {name.slice(0, 1)}
    </span>
  );
}
