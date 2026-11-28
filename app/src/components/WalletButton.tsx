"use client";

/**
 * Top-right wallet button, in the style of Uniswap's "Connect":
 * - disconnected: a "Connect" pill that opens a picker with the demo accounts and the installed wallets;
 * - connected: the account's role and short address, with a menu (switch account, copy, disconnect).
 * Only the connected visitor's own address is ever shown.
 */

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  /** Demo accounts held in this browser (manager, flat 1–5), offered like wallets. */
  demoAccounts: ConnectedWallet[];
  /** e.g. "Manager" or "Flat 3" for the connected account; null if it has no role in the building. */
  roleLabel: string | null;
  /** Bumped by the page to open the picker (e.g. when an action needs a wallet). */
  openRequest: number;
  /** Shown at the top of the picker when the page opened it. */
  hint: string | null;
}) {
  const { wallet, onChange, demoAccounts, roleLabel, openRequest, hint } = props;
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

  // Reconnect to the account used last time: a demo account directly, a wallet only silently
  // (i.e. if the user approved this site before).
  useEffect(() => {
    if (wallet || triedSilent.current) return;
    const name = rememberedWallet();
    if (!name) return;
    const demo = demoAccounts.find((d) => d.name === name);
    if (demo) {
      triedSilent.current = true;
      onChange(demo);
      return;
    }
    const option = options.find((o) => o.name === name);
    if (!option) return;
    triedSilent.current = true;
    option
      .connect(true)
      .then((w) => w && onChange(w))
      .catch(() => {});
  }, [options, demoAccounts, wallet, onChange]);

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
        setMenuOpen(false);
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

  function chosen(w: ConnectedWallet) {
    rememberWallet(w.name);
    onChange(w);
    setPickerOpen(false);
    buttonRef.current?.focus();
  }

  async function connect(option: WalletOption) {
    setConnecting(option.name);
    setError("");
    try {
      const w = await option.connect(false);
      if (!w) throw new Error("The wallet did not share an account.");
      chosen(w);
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
          className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white pl-1.5 pr-3 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-50"
        >
          <WalletIcon name={wallet.name} icon={wallet.icon} size={26} demo={wallet.demo} />
          <span>
            {roleLabel ?? "Not a member"} · <span className="font-mono">{shortAddress(wallet.publicKey)}</span>
          </span>
        </button>
      ) : (
        <button
          ref={buttonRef}
          onClick={() => {
            setError("");
            setPickerOpen(true);
          }}
          className="h-10 rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800"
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
              <WalletIcon name={wallet.name} icon={wallet.icon} size={36} demo={wallet.demo} />
              <div className="min-w-0">
                <p className="font-semibold">{roleLabel ?? "Not a member of this building"}</p>
                <p className="truncate font-mono text-xs text-slate-500">
                  {shortAddress(wallet.publicKey)} · {wallet.demo ? "demo account" : wallet.name}
                </p>
              </div>
            </div>
            <p className="mt-3 rounded-lg bg-slate-50 p-2 text-xs text-slate-600">
              {wallet.demo
                ? "A demo account kept in this browser. Network fees are paid by the app."
                : "You approve every action in your wallet. Network fees are paid by the app, so your wallet pays nothing. Keep it on Devnet."}
            </p>
            <button
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setError("");
                setPickerOpen(true);
              }}
              className="mt-3 w-full rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              Switch account
            </button>
            <div className="mt-2 flex gap-2">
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

      {pickerOpen &&
        // Rendered into <body>: the sticky header uses backdrop-filter, which would otherwise confine
        // this fixed overlay to the header's 64 px. Scrollable, so short screens reach every option.
        createPortal(
        <div
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/40"
          onClick={() => setPickerOpen(false)}
          translate="no"
          lang="en"
        >
          <div className="flex min-h-full items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wallet-picker-title"
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 id="wallet-picker-title" className="text-lg font-bold">
                Connect
              </h2>
              <button onClick={() => setPickerOpen(false)} aria-label="Close" className="text-xl leading-none text-slate-400 hover:text-slate-700">
                ×
              </button>
            </div>
            {hint && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{hint}</p>}

            {demoAccounts.length > 0 && (
              <>
                <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Demo accounts</h3>
                <ul className="mt-2 grid grid-cols-2 gap-2">
                  {demoAccounts.map((d) => {
                    const current = wallet?.publicKey.equals(d.publicKey);
                    return (
                      <li key={d.name}>
                        <button
                          onClick={() => chosen(d)}
                          disabled={current}
                          className="flex w-full items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-left text-sm hover:border-emerald-600 hover:bg-emerald-50 disabled:border-emerald-600 disabled:bg-emerald-50"
                        >
                          <WalletIcon name={d.name} icon="" size={26} demo />
                          <span className="font-semibold">{d.name}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-1 text-xs text-slate-500">Created for this demo; their keys stay in this browser.</p>
              </>
            )}

            <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Your wallet</h3>
            {options.length > 0 ? (
              <ul className="mt-2 space-y-2">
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
              <div className="mt-2 rounded-xl border border-slate-200 p-4 text-sm text-slate-600">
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
              Connecting shares only your public address. The app detects whether it is the building&apos;s manager or a
              flat&apos;s owner and opens the matching page. Your private key never leaves your wallet, and the app pays
              the network fees.
            </p>
          </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function WalletIcon({ name, icon, size, demo }: { name: string; icon: string; size: number; demo?: boolean }) {
  if (icon)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon} alt="" width={size} height={size} className="rounded-full" />;
  const initial = demo ? (name.startsWith("Manager") ? "M" : name.replace(/\D/g, "") || "?") : name.slice(0, 1);
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full font-bold ${
        demo ? (initial === "M" ? "bg-violet-100 text-violet-800" : "bg-emerald-100 text-emerald-800") : "bg-violet-100 text-violet-800"
      }`}
      style={{ width: size, height: size, fontSize: size * 0.42 }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}
