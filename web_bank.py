#!/usr/bin/env python3
"""CLI Web Bank - saldo realtime, pilih bank, dan transfer antar bank.

Data dibaca langsung dari API web bank, lalu auto-sync di belakang layar.
Tampilan hanya digambar ulang kalau ada data yang berubah supaya tidak kedip.

Pemakaian:
    python3 web_bank.py

Menu utama:
    1. Global Server
    2. Server to Server
    0. Keluar

Di daftar bank:
    - Ketik nomor bank lalu Enter untuk melihat saldo & menu transfer
    - m lalu Enter = kembali ke menu utama
    - q lalu Enter = keluar

Transfer bisa dilakukan ke norek yang tertera di Global Server maupun
Server to Server (pilih nomor tujuan atau ketik langsung norek tujuan).
"""

from __future__ import annotations

import argparse
import json
import os
import re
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
    """Error saat mengambil/mengirim data ke API web bank."""


class BankClient:
    def __init__(self, base_url: str, api_key: str | None = None, timeout: float = 15.0):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout

    def _request_json(
        self,
        method: str,
        path: str,
        params: dict[str, str] | None = None,
        body: dict | None = None,
    ) -> dict:
        query = dict(params or {})
        if method == "GET":
            # Cache-buster agar data yang diambil benar-benar terbaru.
            query["_t"] = str(time.time_ns())
        query_string = urllib.parse.urlencode(query)
        url = f"{self.base_url}{path}"
        if query_string:
            url = f"{url}?{query_string}"

        headers = {
            "Accept": "application/json",
            "User-Agent": "WebBankPythonCLI/1.0",
            "Cache-Control": "no-cache",
        }
        if self.api_key:
            headers["X-Api-Key"] = self.api_key

        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")

        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            message = f"HTTP {exc.code}"
            try:
                error_body = json.loads(exc.read().decode("utf-8"))
                if error_body.get("error"):
                    message = f"{message}: {error_body['error']}"
            except Exception:
                pass
            raise BankApiError(message) from exc
        except urllib.error.URLError as exc:
            raise BankApiError(f"Tidak dapat terhubung ke web: {exc.reason}") from exc
        except (TimeoutError, json.JSONDecodeError) as exc:
            raise BankApiError(str(exc)) from exc

    def _get_json(self, path: str, params: dict[str, str] | None = None) -> dict:
        return self._request_json("GET", path, params=params)

    def post_json(self, path: str, body: dict) -> dict:
        return self._request_json("POST", path, body=body)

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

    def transfer(
        self,
        source_bank: str,
        destination_bank: str,
        destination_account: str,
        destination_name: str,
        amount: int,
        sender_name: str,
        sender_account: str,
    ) -> dict:
        data = self.post_json("/api/mobile/transfer", {
            "sourceBank": source_bank,
            "destinationBank": destination_bank,
            "destination": destination_account,
            "destinationName": destination_name,
            "amount": amount,
            "adminFee": 0,
            "currency": "IDR",
            "type": "transfer",
            "senderName": sender_name,
            "senderAccount": sender_account,
        })
        if not data.get("success"):
            raise BankApiError(str(data.get("error") or "Transfer gagal"))
        return data


def clear_screen() -> None:
    if sys.stdout.isatty():
        # Bersihkan layar + scrollback supaya perpindahan menu tidak menumpuk.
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


def make_table_lines(headers: list[str], rows: list[list[str]]) -> list[str]:
    widths = [len(header) for header in headers]
    for row in rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(cell))

    def format_row(row: list[str]) -> str:
        return " | ".join(cell.ljust(widths[i]) for i, cell in enumerate(row))

    lines = [format_row(headers), "-+-".join("-" * width for width in widths)]
    for row in rows:
        lines.append(format_row(row))
    return lines


def draw_lines(lines: list[str], repaint: bool = False) -> None:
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


def profile_signature(profile: dict) -> tuple:
    return (
        profile.get("name"),
        profile.get("account_number"),
        profile.get("balance"),
    )


def render_table(
    mode_label: str,
    bank_names: list[str],
    snapshot: dict[str, dict],
    repaint: bool = False,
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

    lines: list[str] = [
        "=" * 84,
        f"  WEB BANK - {mode_label.upper()}",
        "=" * 84,
    ]
    lines.extend(make_table_lines(headers, rows))
    lines.extend([
        "=" * 84,
        f"  Pilih nomor bank [1-{len(bank_names)}] | Enter = refresh | m = menu utama | q = keluar",
        "  Saldo dibaca langsung dari database web. Transfer di web akan langsung terlihat.",
    ])
    draw_lines(lines, repaint=repaint)


def render_detail(
    mode_label: str,
    bank_name: str,
    profile: dict,
    repaint: bool = False,
) -> None:
    lines = [
        "=" * 84,
        f"  DETAIL BANK - {mode_label.upper()}",
        "=" * 84,
        f"  Bank          : {strip_s2s(bank_name)}",
        f"  Pemilik       : {profile.get('name') or '-'}",
        f"  No. Rekening  : {profile.get('account_number') or '-'}",
        f"  Saldo         : {format_rupiah(profile.get('balance', 0))}",
        "=" * 84,
        "  1. Transfer ke bank lain",
        "  2. Refresh saldo",
        "  3. Kembali ke daftar bank",
        "  0. Kembali ke menu utama",
        "=" * 84,
        "  Pilih aksi [0-3] lalu Enter | q = keluar",
    ]
    draw_lines(lines, repaint=repaint)


def wait_for_input(timeout: float | None) -> str | None:
    """Tunggu input user atau timeout, tanpa memblokir auto-sync."""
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
        time.sleep(timeout if timeout is not None else 0.2)
        return None


def ask(prompt: str) -> str | None:
    try:
        return input(prompt)
    except EOFError:
        return None


def fetch_all_accounts(client: BankClient, bank_names: list[str]) -> list[dict]:
    """Ambil semua rekening dari Global Server dan Server to Server."""
    accounts: list[dict] = []
    for is_s2s in (False, True):
        mode_label = "Server to Server" if is_s2s else "Global Server"
        mode_short = "S2S" if is_s2s else "Global"
        snapshot = fetch_snapshot(client, bank_names, is_s2s)
        for bank_name in bank_names:
            result = snapshot.get(bank_name, {})
            if result.get("error"):
                continue
            profile = result.get("profile") or {}
            api_bank = f"{bank_name} (S2S)" if is_s2s else bank_name
            accounts.append({
                "bank_name": bank_name,
                "api_bank": api_bank,
                "mode_label": mode_label,
                "mode_short": mode_short,
                "is_s2s": is_s2s,
                "name": str(profile.get("name") or "-"),
                "account_number": str(profile.get("account_number") or "-"),
                "balance": profile.get("balance", 0),
            })
    return accounts


def resolve_destination(raw: str, destinations: list[dict]) -> tuple[dict | None, str | None]:
    value = raw.strip()
    if not value:
        return None, "Pilihan tujuan kosong."

    if value.isdigit():
        index = int(value)
        if 1 <= index <= len(destinations):
            return destinations[index - 1], None

    key = value.replace(" ", "").replace("-", "")
    matches = [
        dest for dest in destinations
        if dest["account_number"].replace(" ", "").replace("-", "") == key
    ]
    if len(matches) == 1:
        return matches[0], None
    if len(matches) > 1:
        return None, "Norek tersebut ada di beberapa bank. Masukkan nomor tujuan dari daftar."
    return None, "Rekening tujuan tidak ditemukan di daftar Global Server / Server to Server."


def transfer_flow(
    client: BankClient,
    bank_names: list[str],
    source_mode_label: str,
    source_is_s2s: bool,
    source_bank_name: str,
    source_profile: dict,
) -> str:
    """Alur transfer. Return 'back', 'menu', atau 'exit'."""
    clear_screen()
    print("Memuat daftar rekening tujuan dari Global Server & Server to Server...")
    try:
        accounts = fetch_all_accounts(client, bank_names)
    except Exception as exc:
        print(f"Gagal mengambil daftar rekening tujuan: {exc}")
        ask("Tekan Enter untuk kembali...")
        return "back"

    destinations = [
        account for account in accounts
        if not (
            account["bank_name"] == source_bank_name
            and account["is_s2s"] == source_is_s2s
        )
    ]
    if not destinations:
        print("Tidak ada rekening tujuan yang tersedia.")
        ask("Tekan Enter untuk kembali...")
        return "back"

    clear_screen()
    headers = ["No", "Mode", "Bank", "Pemilik", "No. Rekening", "Saldo"]
    rows = []
    for index, dest in enumerate(destinations, start=1):
        rows.append([
            str(index),
            dest["mode_short"],
            strip_s2s(dest["bank_name"]),
            dest["name"],
            dest["account_number"],
            format_rupiah(dest["balance"]),
        ])

    lines: list[str] = [
        "=" * 110,
        "  TRANSFER - PILIH BANK TUJUAN",
        "=" * 110,
    ]
    lines.extend(make_table_lines(headers, rows))
    lines.extend([
        "=" * 110,
        "  Pilih nomor tujuan, atau ketik langsung nomor rekening tujuan. 0 = batal.",
    ])
    draw_lines(lines)

    dest: dict | None = None
    while dest is None:
        raw_choice = ask("Pilih tujuan: ")
        if raw_choice is None:
            return "exit"
        raw_choice = raw_choice.strip()
        if raw_choice in ("", "0", "b", "back"):
            return "back"
        dest, error = resolve_destination(raw_choice, destinations)
        if error:
            print(f"  {error}")

    source_owner = str(source_profile.get("name") or "-")
    source_account = str(source_profile.get("account_number") or "-")
    source_api_bank = f"{source_bank_name} (S2S)" if source_is_s2s else source_bank_name

    print()
    print(f"  Dari     : {source_mode_label} - {strip_s2s(source_bank_name)} - {source_owner} ({source_account})")
    print(f"  Ke       : {dest['mode_label']} - {strip_s2s(dest['bank_name'])} - {dest['name']} ({dest['account_number']})")
    print(f"  Saldo    : {format_rupiah(source_profile.get('balance', 0))}")
    print()

    amount: int | None = None
    while amount is None:
        raw_amount = ask("Nominal transfer (IDR): ")
        if raw_amount is None:
            return "exit"
        raw_amount = raw_amount.strip()
        if raw_amount in ("", "0", "b", "back"):
            return "back"
        digits = re.sub(r"\D", "", raw_amount)
        if not digits or int(digits) <= 0:
            print("  Nominal tidak valid. Masukkan angka lebih dari 0.")
            continue
        amount = int(digits)

    print()
    print("=" * 84)
    print("  KONFIRMASI TRANSFER")
    print("=" * 84)
    print(f"  Dari       : {source_mode_label} - {strip_s2s(source_bank_name)} - {source_owner} ({source_account})")
    print(f"  Ke         : {dest['mode_label']} - {strip_s2s(dest['bank_name'])} - {dest['name']} ({dest['account_number']})")
    print(f"  Nominal    : {format_rupiah(amount)}")
    print(f"  Biaya      : {format_rupiah(0)}")
    print(f"  Total      : {format_rupiah(amount)}")
    print("=" * 84)
    confirm = ask("Lanjutkan transfer? (y/n): ")
    if confirm is None:
        return "exit"
    if confirm.strip().lower() not in ("y", "ya", "yes"):
        return "back"

    print("\nMemproses transfer...")
    try:
        result = client.transfer(
            source_bank=source_api_bank,
            destination_bank=dest["api_bank"],
            destination_account=dest["account_number"],
            destination_name=dest["name"],
            amount=amount,
            sender_name=source_owner,
            sender_account=source_account,
        )
    except Exception as exc:
        print()
        print("=" * 84)
        print("  TRANSFER GAGAL")
        print("=" * 84)
        print(f"  {exc}")
        print("=" * 84)
        ask("Tekan Enter untuk kembali...")
        return "back"

    new_balance = result.get("newBalance", 0)
    print()
    print("=" * 84)
    print("  TRANSFER BERHASIL")
    print("=" * 84)
    print(f"  Ref No     : {result.get('refNo', '-')}")
    print(f"  Tanggal    : {result.get('date', '-')}")
    print(f"  Dari       : {source_mode_label} - {strip_s2s(source_bank_name)} - {source_owner} ({source_account})")
    print(f"  Ke         : {dest['mode_label']} - {strip_s2s(dest['bank_name'])} - {dest['name']} ({dest['account_number']})")
    print(f"  Nominal    : {format_rupiah(amount)}")
    print(f"  Sisa Saldo : {format_rupiah(new_balance)}")
    print("=" * 84)
    ask("Tekan Enter untuk kembali ke detail bank...")
    return "back"


def bank_detail_loop(
    client: BankClient,
    mode_label: str,
    is_s2s: bool,
    bank_name: str,
    bank_names: list[str],
    initial_profile: dict,
    interval: float,
) -> str:
    """Tampilan detail bank + pilihan transfer. Return 'list', 'menu', atau 'exit'."""
    api_bank = f"{bank_name} (S2S)" if is_s2s else bank_name

    def get_profile() -> dict:
        data = client.get_account(api_bank)
        return data.get("profile") or {}

    profile = initial_profile
    profile_sig = profile_signature(profile)

    clear_screen()
    render_detail(mode_label, bank_name, profile)

    while True:
        action = wait_for_input(interval)
        if action in ("0", "m", "menu", "kembali"):
            return "menu"
        if action in ("q", "exit", "quit", "keluar"):
            return "exit"
        if action in ("3", "b", "back"):
            return "list"
        if action in ("1", "t", "transfer"):
            result = transfer_flow(
                client,
                bank_names,
                mode_label,
                is_s2s,
                bank_name,
                profile,
            )
            if result == "menu":
                return "menu"
            if result == "exit":
                return "exit"
            clear_screen()
            try:
                profile = get_profile()
            except Exception as exc:
                print(f"Gagal mengambil data saldo terbaru: {exc}")
            render_detail(mode_label, bank_name, profile)
            profile_sig = profile_signature(profile)
            continue

        forced_refresh = action is not None
        try:
            new_profile = get_profile()
            new_sig = profile_signature(new_profile)
            if forced_refresh or new_sig != profile_sig:
                render_detail(mode_label, bank_name, new_profile, repaint=True)
                profile = new_profile
                profile_sig = new_sig
        except Exception:
            # Gangguan jaringan sesaat: biarkan tampilan sebelumnya.
            pass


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
    """Tampilkan daftar bank mode terpilih. Return 'menu' atau 'exit'."""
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
    render_table(mode_label, bank_names, snapshot)
    last_signature = snapshot_signature(bank_names, snapshot)

    while True:
        action = wait_for_input(interval)
        if action in ("m", "0", "menu", "kembali", "b", "back"):
            return "menu"
        if action in ("q", "exit", "quit", "keluar"):
            return "exit"

        if action is not None and action.isdigit():
            selected = int(action)
            if 1 <= selected <= len(bank_names):
                bank_name = bank_names[selected - 1]
                result_data = snapshot.get(bank_name, {})
                initial_profile = result_data.get("profile") or {}
                detail_result = bank_detail_loop(
                    client,
                    mode_label,
                    is_s2s,
                    bank_name,
                    bank_names,
                    initial_profile,
                    interval,
                )
                if detail_result == "menu":
                    return "menu"
                if detail_result == "exit":
                    return "exit"
                # Kembali ke daftar bank dengan data terbaru
                clear_screen()
                snapshot = fetch_snapshot(client, bank_names, is_s2s)
                render_table(mode_label, bank_names, snapshot)
                last_signature = snapshot_signature(bank_names, snapshot)
                continue

        forced_refresh = action is not None  # Enter / input lain = refresh paksa
        new_snapshot = fetch_snapshot(client, bank_names, is_s2s)
        new_signature = snapshot_signature(bank_names, new_snapshot)

        # Auto-sync berjalan diam-diam. Layar hanya digambar ulang jika data berubah.
        if forced_refresh or new_signature != last_signature:
            render_table(mode_label, bank_names, new_snapshot, repaint=True)
            last_signature = new_signature
            snapshot = new_snapshot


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
        help=f"Interval auto-sync dalam detik (default: {DEFAULT_INTERVAL:g})",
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
