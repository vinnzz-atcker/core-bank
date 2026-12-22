#!/usr/bin/env python3
"""CLI Web Bank - menampilkan saldo bank secara realtime dari web bank.

Script ini membaca data langsung dari API web bank (bukan dari file lokal),
lalu otomatis refresh berkala sehingga perubahan saldo dari web (misalnya
setelah transfer) ikut terlihat di terminal.

Pemakaian:
    python3 web_bank.py

Saat dijalankan, script langsung menampilkan saldo Global Server dan
Server to Server untuk semua bank sekaligus, lalu auto-refresh.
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
        sys.stdout.write("\033[2J\033[H")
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


def fetch_snapshots(client: BankClient, bank_names: list[str]) -> tuple[dict[str, dict], dict[str, dict]]:
    global_results: dict[str, dict] = {}
    s2s_results: dict[str, dict] = {}

    tasks: list[tuple[str, str, str]] = []
    for bank_name in bank_names:
        tasks.append(("global", bank_name, bank_name))
        tasks.append(("s2s", bank_name, f"{bank_name} (S2S)"))

    max_workers = max(1, min(16, len(tasks)))
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        future_map = {
            pool.submit(client.get_account, api_bank_name): (mode, bank_name)
            for mode, bank_name, api_bank_name in tasks
        }
        for future in as_completed(future_map):
            mode, bank_name = future_map[future]
            target = global_results if mode == "global" else s2s_results
            try:
                data = future.result()
                target[bank_name] = {"profile": data.get("profile") or {}}
            except Exception as exc:  # tetap tampilkan bank lain jika satu gagal
                target[bank_name] = {"error": str(exc)}

    return global_results, s2s_results


def print_bank_table(
    title: str,
    bank_names: list[str],
    snapshot: dict[str, dict],
) -> None:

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

    print(f"[ {title} ]")
    print(format_row(headers))
    print("-+-".join("-" * width for width in widths))
    for row in rows:
        print(format_row(row))


def render_dashboard(
    base_url: str,
    interval: float,
    bank_names: list[str],
    global_snapshot: dict[str, dict],
    s2s_snapshot: dict[str, dict],
) -> None:
    updated_at = datetime.now().strftime("%H:%M:%S")
    print("=" * 84)
    print("  WEB BANK - REALTIME BALANCE (GLOBAL SERVER & SERVER TO SERVER)")
    print(f"  Sumber     : {base_url}")
    print(f"  Diperbarui : {updated_at} (auto-refresh tiap {interval:g} detik)")
    print("=" * 84)
    print_bank_table("GLOBAL SERVER", bank_names, global_snapshot)
    print()
    print_bank_table("SERVER TO SERVER", bank_names, s2s_snapshot)
    print("=" * 84)
    print("  Enter = refresh sekarang | ketik q lalu Enter = keluar | Ctrl+C = keluar")
    print("  Saldo dibaca langsung dari database web. Transfer di web akan langsung terlihat.")


def wait_for_input(timeout: float) -> str | None:
    """Tunggu input user atau timeout, tanpa memblokir auto-refresh."""
    try:
        import select

        ready, _, _ = select.select([sys.stdin], [], [], timeout)
        if ready:
            line = sys.stdin.readline()
            if line == "":
                # stdin ditutup / EOF
                return "0"
            return line.strip().lower()
        return None
    except Exception:
        time.sleep(timeout)
        return None


def live_all(client: BankClient, interval: float) -> None:
    bank_names: list[str] | None = None

    while True:
        clear_screen()
        if bank_names is None:
            try:
                bank_names = client.get_bank_list()
            except Exception as exc:
                print("=" * 84)
                print("  WEB BANK - REALTIME BALANCE")
                print("=" * 84)
                print(f"  Gagal mengambil daftar bank dari {client.base_url}")
                print(f"  Error: {exc}")
                print("  Mencoba lagi otomatis... (ketik q lalu Enter untuk keluar)")
                action = wait_for_input(interval)
                if action in ("0", "q", "exit", "quit", "keluar"):
                    return
                continue

        try:
            global_snapshot, s2s_snapshot = fetch_snapshots(client, bank_names)
            render_dashboard(
                client.base_url,
                interval,
                bank_names,
                global_snapshot,
                s2s_snapshot,
            )
        except Exception as exc:
            print("=" * 84)
            print("  WEB BANK - REALTIME BALANCE")
            print("=" * 84)
            print(f"  Gagal mengambil data saldo: {exc}")
            print("  Mencoba lagi otomatis... (ketik q lalu Enter untuk keluar)")

        action = wait_for_input(interval)
        if action in ("0", "q", "exit", "quit", "keluar"):
            return
        # Enter atau input lain = langsung refresh di iterasi berikutnya.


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

    try:
        live_all(client, args.interval)
    except KeyboardInterrupt:
        print("\nTerima kasih. Keluar.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nTerima kasih. Keluar.")
