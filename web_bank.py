#!/usr/bin/env python3
"""CLI Web Bank - menampilkan saldo bank secara realtime dari web bank.

Script ini membaca data langsung dari API web bank (bukan dari file lokal),
lalu otomatis refresh berkala sehingga perubahan saldo dari web (misalnya
setelah transfer) ikut terlihat di terminal.

Pemakaian:
    python3 web_bank.py

Menu:
    1. Global Server
    2. Server to Server
    0. Keluar

Saat berada di tampilan saldo:
    - Enter = refresh sekarang
    - m lalu Enter = kembali ke menu (bisa pilih mode lain)
    - q lalu Enter = keluar
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

DEFAULT_BASE_URL = os.environ.get(
    "WEB_BANK_URL",
    "https://core-globalserver-bank.vercel.app",
)
DEFAULT_INTERVAL = float(os.environ.get("WEB_BANK_REFRESH_SECONDS", "3"))


class BankApiError(RuntimeError):
    """Error saat mengambil data dari API web bank."""


class BankClient:
    def __init__(self, base_url: str, api_key: str | None = None, timeout: float = 15.0):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout

    def _get_json(self, path: str, params: dict[str, str] | None = None) -> dict:
        query = dict(params or {})
        # Cache-buster agar data yang diambil benar-benar terbaru.
        query["_t"] = str(time.time_ns())
        url = f"{self.base_url}{path}?{urllib.parse.urlencode(query)}"
        headers = {
            "Accept": "application/json",
            "User-Agent": "WebBankPythonCLI/1.0",
            "Cache-Control": "no-cache",
        }
        if self.api_key:
            headers["X-Api-Key"] = self.api_key

        request = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            message = f"HTTP {exc.code}"
            try:
                body = json.loads(exc.read().decode("utf-8"))
                if body.get("error"):
                    message = f"{message}: {body['error']}"
            except Exception:
                pass
            raise BankApiError(message) from exc
        except urllib.error.URLError as exc:
            raise BankApiError(f"Tidak dapat terhubung ke web: {exc.reason}") from exc
        except (TimeoutError, json.JSONDecodeError) as exc:
            raise BankApiError(str(exc)) from exc

    def get_bank_list(self) -> list[str]:
        data = self._get_json("/api/mobile/account", {"bank": "BCA"})
        banks = data.get("banks") or []
        names = [str(bank.get("name", "")).strip() for bank in banks]
        names = [name for name in names if name]
        if not names:
            raise BankApiError("Daftar bank kosong dari API web")
        return names

    def get_account(self, bank_name: str) -> dict:
        data = self._get_json("/api/mobile/account", {"bank": bank_name})
        if not data.get("success"):
            raise BankApiError(str(data.get("error") or "Gagal mengambil data rekening"))
        return data


def clear_screen() -> None:
    if sys.stdout.isatty():
        # Bersihkan layar + scrollback supaya tampilan refresh tidak menumpuk.
        sys.stdout.write("\033[3J\033[2J\033[H")
        sys.stdout.flush()


def format_rupiah(value: object) -> str:
    try:
        amount = int(round(float(value)))
    except (TypeError, ValueError):
        amount = 0
    sign = "-" if amount < 0 else ""
    return f"{sign}Rp. {abs(amount):,}".replace(",", ".")


def strip_s2s(bank_name: str) -> str:
    if bank_name.lower().endswith("(s2s)"):
        return bank_name[:-5].strip()
    return bank_name


def fetch_snapshot(client: BankClient, bank_names: list[str], is_s2s: bool) -> dict[str, dict]:
    results: dict[str, dict] = {}

    def fetch_one(bank_name: str) -> tuple[str, dict]:
        api_bank_name = f"{bank_name} (S2S)" if is_s2s else bank_name
        try:
            data = client.get_account(api_bank_name)
            return bank_name, {"profile": data.get("profile") or {}}
        except Exception as exc:  # tetap tampilkan bank lain jika satu gagal
            return bank_name, {"error": str(exc)}

    max_workers = max(1, min(8, len(bank_names)))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futures = {pool.submit(fetch_one, bank_name): bank_name for bank_name in bank_names}
        for future in as_completed(futures):
            bank_name, result = future.result()
            results[bank_name] = result
    return results


def snapshot_signature(bank_names: list[str], snapshot: dict[str, dict]) -> tuple:
    """Penanda isi data untuk mendeteksi apakah saldo benar-benar berubah."""
    items = []
    for bank_name in bank_names:
        result = snapshot.get(bank_name, {})
        if result.get("error"):
            items.append((bank_name, "error", result.get("error")))
            continue
        profile = result.get("profile") or {}
        items.append((
            bank_name,
            profile.get("name"),
            profile.get("account_number"),
            profile.get("balance"),
        ))
    return tuple(items)


def render_table(
    mode_label: str,
    base_url: str,
    interval: float,
    bank_names: list[str],
    snapshot: dict[str, dict],
    repaint: bool = False,
) -> None:
    updated_at = datetime.now().strftime("%H:%M:%S")
    lines: list[str] = [
        "=" * 84,
        f"  WEB BANK - {mode_label.upper()}",
        f"  Sumber     : {base_url}",
        f"  Diperbarui : {updated_at} (auto-sync tiap {interval:g} detik, tanpa kedip)",
        "=" * 84,
    ]

    headers = ["No", "Bank", "Pemilik", "No. Rekening", "Saldo"]
    rows: list[list[str]] = []

    for index, bank_name in enumerate(bank_names, start=1):
        result = snapshot.get(bank_name, {})
        if result.get("error"):
            rows.append([
                str(index),
                strip_s2s(bank_name),
                "-",
                "-",
                f"ERROR: {result['error']}",
            ])
            continue

        profile = result.get("profile") or {}
        rows.append([
            str(index),
            strip_s2s(bank_name),
            str(profile.get("name") or "-"),
            str(profile.get("account_number") or "-"),
            format_rupiah(profile.get("balance", 0)),
        ])

    widths = [len(header) for header in headers]
    for row in rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(cell))

    def format_row(row: list[str]) -> str:
        return " | ".join(cell.ljust(widths[i]) for i, cell in enumerate(row))

    lines.append(format_row(headers))
    lines.append("-+-".join("-" * width for width in widths))
    for row in rows:
        lines.append(format_row(row))

    lines.extend([
        "=" * 84,
        "  Enter = refresh sekarang | ketik m lalu Enter = kembali ke menu | ketik q = keluar",
        "  Saldo dibaca langsung dari database web. Transfer di web akan langsung terlihat.",
    ])

    if not sys.stdout.isatty():
        print("\n".join(lines))
        return

    if repaint:
        # Gambar ulang di tempat (tanpa clear layar) hanya saat data berubah.
        sys.stdout.write("\033[H")
        for line in lines:
            sys.stdout.write("\033[K" + line + "\n")
        sys.stdout.write("\033[J")
        sys.stdout.flush()
    else:
        for line in lines:
            print(line)
        sys.stdout.flush()


def wait_for_input(timeout: float) -> str | None:
    """Tunggu input user atau timeout, tanpa memblokir auto-refresh."""
    try:
        import select

        ready, _, _ = select.select([sys.stdin], [], [], timeout)
        if ready:
            line = sys.stdin.readline()
            if line == "":
                # stdin ditutup / EOF
                return "q"
            return line.strip().lower()
        return None
    except Exception:
        time.sleep(timeout)
        return None


def show_menu() -> str | None:
    while True:
        clear_screen()
        print("=" * 84)
        print("  WEB BANK CLI - REALTIME BALANCE")
        print("=" * 84)
        print("  1. Global Server")
        print("  2. Server to Server")
        print("  0. Keluar")
        print("=" * 84)
        try:
            choice = input("Pilih opsi [0-2]: ").strip()
        except EOFError:
            return None
        if choice in ("0", "q", "exit", "keluar"):
            return None
        if choice in ("1", "2"):
            return choice
        print("Pilihan tidak valid. Masukkan 1, 2, atau 0.")
        time.sleep(0.8)


def live_mode(client: BankClient, choice: str, interval: float) -> str:
    """Tampilkan saldo mode terpilih. Return 'menu' atau 'exit'."""
    is_s2s = choice == "2"
    mode_label = "Server to Server" if is_s2s else "Global Server"

    bank_names: list[str] | None = None
    while bank_names is None:
        clear_screen()
        try:
            bank_names = client.get_bank_list()
        except Exception as exc:
            print("=" * 84)
            print(f"  WEB BANK - {mode_label.upper()}")
            print("=" * 84)
            print(f"  Gagal mengambil daftar bank dari {client.base_url}")
            print(f"  Error: {exc}")
            print("  Enter = coba lagi | ketik m lalu Enter = menu | ketik q = keluar")
            action = wait_for_input(None)
            if action in ("m", "0", "menu", "kembali", "b", "back"):
                return "menu"
            if action in ("q", "exit", "quit", "keluar"):
                return "exit"

    clear_screen()
    snapshot = fetch_snapshot(client, bank_names, is_s2s)
    render_table(mode_label, client.base_url, interval, bank_names, snapshot)
    last_signature = snapshot_signature(bank_names, snapshot)

    while True:
        action = wait_for_input(interval)
        if action in ("m", "0", "menu", "kembali", "b", "back"):
            return "menu"
        if action in ("q", "exit", "quit", "keluar"):
            return "exit"

        forced_refresh = action is not None  # Enter / input lain = refresh paksa
        new_snapshot = fetch_snapshot(client, bank_names, is_s2s)
        new_signature = snapshot_signature(bank_names, new_snapshot)

        # Auto-sync berjalan diam-diam. Layar hanya digambar ulang jika data berubah.
        if forced_refresh or new_signature != last_signature:
            render_table(
                mode_label,
                client.base_url,
                interval,
                bank_names,
                new_snapshot,
                repaint=True,
            )
            last_signature = new_signature


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Tampilkan saldo bank realtime dari web bank (Global Server / Server to Server)."
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_BASE_URL,
        help=f"Base URL web bank (default: {DEFAULT_BASE_URL})",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=DEFAULT_INTERVAL,
        help=f"Interval auto-refresh dalam detik (default: {DEFAULT_INTERVAL:g})",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    if args.interval <= 0:
        print("Interval harus lebih dari 0 detik.")
        sys.exit(2)

    api_key = os.environ.get("WEB_BANK_API_KEY") or os.environ.get("MOBILE_API_KEY")
    client = BankClient(args.url, api_key=api_key)

    while True:
        try:
            choice = show_menu()
        except KeyboardInterrupt:
            clear_screen()
            print("Terima kasih. Keluar.")
            return

        if choice is None:
            clear_screen()
            print("Terima kasih. Keluar.")
            return

        try:
            result = live_mode(client, choice, args.interval)
        except KeyboardInterrupt:
            # Ctrl+C saat live mode = kembali ke menu utama
            continue

        if result == "exit":
            clear_screen()
            print("Terima kasih. Keluar.")
            return


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nTerima kasih. Keluar.")
