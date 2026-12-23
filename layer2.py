#!/usr/bin/env python3
"""CLI Layer 2 Bank - saldo realtime, pilih bank, dan transfer antar bank.

Data diambil langsung dari API layer 2 bank setiap kali menu dibuka atau
di-refresh, tanpa auto-refresh berkala dan tanpa menggeser/menggambar ulang
layar. Tampilan dibuat statis dan sederhana supaya tidak berkedip.

Pemakaian:
    Jalankan script ini dengan python3.

Menu utama:
    1. Global Server
    2. Server to Server
    0. Keluar

Di daftar bank:
    - Ketik nomor bank lalu Enter untuk melihat saldo & menu transfer
    - Enter / r = refresh data dari layer 2
    - 0 / b = kembali ke menu utama
    - q = keluar

Di detail bank:
    - 1 = transfer
    - 2 = refresh saldo
    - 3 / b = kembali ke daftar bank
    - 4 = inquiry / riwayat transaksi
    - 5 = notifikasi (hapus satu / semua notifikasi)
    - 0 = kembali ke menu utama
    - q = keluar

Transfer bisa dilakukan ke norek yang tertera di Global Server maupun
Server to Server (pilih nomor tujuan atau ketik langsung norek tujuan).
Mata uang transfer bisa dipilih IDR/USD/EUR mengikuti kurs live layer 2, dan
riwayat transaksi ditampilkan sesuai mata uang transaksinya.
Semua prompt transfer punya opsi batal 0/b.
"""

from __future__ import annotations

import argparse
import atexit
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

GREEN = "\033[92m"
RESET_COLOR = "\033[0m"
DEFAULT_EXCHANGE_RATES = {
    "IDR": 1.0,
    "USD": 16000.0,
    "EUR": 17500.0,
}
DEFAULT_MT103_API_URL = os.environ.get("MT103_API_URL", "http://127.0.0.1:8000")
BANK_BICS = {
    "BCA": "CENAIDJAXXX",
    "Bank Mandiri": "BMRIIDJAXXX",
    "BRI": "BBRIIDJAXXX",
    "BNI": "BNINIDJAXXX",
    "BSI": "BSIIDJAXXX",
    "OCBC": "OCBCIDJAXXX",
    "Deutsche Bank": "DEUTDEFFXXX",
    "Core Bank": "COREIDJAXXX",
}

DEFAULT_BASE_URL = os.environ.get(
    "LAYER2_BANK_URL",
    "https://core-globalserver-bank.vercel.app",
)


class BankApiError(RuntimeError):
    """Error saat mengambil/mengirim data ke API layer 2 bank."""


class Mt103ApiError(RuntimeError):
    """Error saat mengirim MT103 ke API konversi pacs.008."""


def _stop_local_process(process: subprocess.Popen) -> None:
    try:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3)
            except Exception:
                process.kill()
    except Exception:
        pass


class Mt103ApiClient:
    """Client untuk API konversi SWIFT MT103 -> ISO 20022 pacs.008."""

    def __init__(self, base_url: str, timeout: float = 20.0):
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout

    def health(self) -> bool:
        try:
            request = urllib.request.Request(
                f"{self.base_url}/health",
                headers={"Accept": "application/json"},
            )
            with urllib.request.urlopen(request, timeout=3) as response:
                data = json.loads(response.read().decode("utf-8"))
                return response.status == 200 and data.get("status") == "ok"
        except Exception:
            return False

    def convert_text(self, raw_mt103: str) -> str:
        body = json.dumps({"raw_mt103": raw_mt103}).encode("utf-8")
        request = urllib.request.Request(
            f"{self.base_url}/api/v1/convert/text",
            data=body,
            headers={
                "Accept": "application/xml",
                "Content-Type": "application/json",
                "User-Agent": "Layer2BankPythonCLI/1.0",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                return response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            message = f"HTTP {exc.code}"
            try:
                error_body = json.loads(exc.read().decode("utf-8"))
                if error_body.get("detail"):
                    message = f"{message}: {error_body['detail']}"
                elif error_body.get("error"):
                    message = f"{message}: {error_body['error']}"
            except Exception:
                pass
            raise Mt103ApiError(message) from exc
        except urllib.error.URLError as exc:
            raise Mt103ApiError(f"Tidak dapat terhubung ke API MT103: {exc.reason}") from exc
        except (TimeoutError, UnicodeDecodeError) as exc:
            raise Mt103ApiError(str(exc)) from exc


def _find_mt103_api_directory() -> Path | None:
    candidates: list[Path] = []
    env_dir = os.environ.get("MT103_API_DIR")
    if env_dir:
        candidates.append(Path(env_dir).expanduser())
    candidates.extend([
        Path.cwd(),
        Path(__file__).resolve().parent,
        Path.home() / "Documents" / "Default Project" / "mt103-to-pacs008",
        Path.home() / "Downloads" / "Telegram Desktop",
    ])
    for candidate in candidates:
        try:
            api_file = candidate / "api.py"
            if api_file.is_file() and "/api/v1/convert/text" in api_file.read_text(encoding="utf-8", errors="ignore"):
                return candidate
        except Exception:
            continue
    return None


def _start_local_mt103_api(api_url: str) -> subprocess.Popen | None:
    parsed = urllib.parse.urlparse(api_url)
    host = parsed.hostname or "127.0.0.1"
    if host not in ("127.0.0.1", "localhost"):
        return None
    port = parsed.port or 8000
    api_dir = _find_mt103_api_directory()
    if api_dir is None:
        return None

    venv_python = api_dir / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    python_exe = str(venv_python) if venv_python.exists() else sys.executable
    command = [
        python_exe,
        "-m",
        "uvicorn",
        "api:app",
        "--host",
        host,
        "--port",
        str(port),
        "--log-level",
        "warning",
    ]
    popen_kwargs: dict = {
        "cwd": str(api_dir),
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        popen_kwargs["creationflags"] = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        process = subprocess.Popen(command, **popen_kwargs)
    except Exception:
        return None

    atexit.register(_stop_local_process, process)
    client = Mt103ApiClient(api_url)
    deadline = time.time() + 12
    while time.time() < deadline:
        if process.poll() is not None:
            return None
        if client.health():
            return process
        time.sleep(0.25)
    _stop_local_process(process)
    return None


def ensure_mt103_api(api_url: str) -> Mt103ApiClient:
    client = Mt103ApiClient(api_url)
    if client.health():
        return client
    _start_local_mt103_api(api_url)
    if client.health():
        return client
    raise Mt103ApiError(
        f"API MT103 tidak aktif di {api_url}. Jalankan FastAPI-nya terlebih dahulu "
        f"(uvicorn api:app --host 127.0.0.1 --port 8000) atau set MT103_API_URL."
    )


def _bank_bic(bank_name: str) -> str:
    return BANK_BICS.get(strip_s2s(bank_name), "COREIDJAXXX")


def _bic12(bic: str) -> str:
    bic = (bic or "").upper()
    if len(bic) >= 12:
        return bic[:12]
    if len(bic) == 11:
        return bic + "X"
    return (bic + "XXXX")[:12].ljust(12, "X")


def _mt_line(value: str, fallback: str) -> str:
    cleaned = " ".join(str(value or "").split())
    return (cleaned or fallback)[:35]


def build_mt103_message(
    ref_no: str,
    source_bank_name: str,
    destination_bank_name: str,
    source_owner: str,
    source_account: str,
    destination_owner: str,
    destination_account: str,
    amount: int | float,
    currency: str,
) -> tuple[str, str]:
    """Buat pesan SWIFT MT103 dari data transfer layer 2."""
    uetr = str(uuid.uuid4())
    sender_bic = _bank_bic(source_bank_name)
    receiver_bic = _bank_bic(destination_bank_name)
    value_date = datetime.now().strftime("%y%m%d")
    currency = (currency or "IDR").upper()

    numeric_amount = float(amount)
    if numeric_amount.is_integer():
        amount_mt = f"{int(numeric_amount)},00"
    else:
        amount_mt = f"{numeric_amount:.2f}".replace(".", ",")

    msg_ref = (ref_no or f"TXN{uuid.uuid4().hex[:10].upper()}")[:16]
    sender_name = _mt_line(source_owner, "SENDER")
    sender_acc = _mt_line(source_account, "0000000000")
    receiver_name = _mt_line(destination_owner, "BENEFICIARY")
    receiver_acc = _mt_line(destination_account, "0000000000")

    lines = [
        "{1:F01" + _bic12(sender_bic) + "0000000000}",
        "{2:I103" + _bic12(receiver_bic) + "N}",
        "{3:{121:" + uetr + "}}",
        "{4:",
        f":20:{msg_ref}",
        ":23B:CRED",
        f":32A:{value_date}{currency}{amount_mt}",
        f":33B:{currency}{amount_mt}",
        f":50K:/{sender_acc}",
        sender_name,
        "LAYER 2 BANK",
        "JAKARTA, ID",
        f":52A:{sender_bic}",
        f":57A:{receiver_bic}",
        f":59:/{receiver_acc}",
        receiver_name,
        "LAYER 2 BANK",
        "JAKARTA, ID",
        f":70:TRANSFER {msg_ref}",
        ":71A:SHA",
        "-}",
    ]
    return "\n".join(lines), uetr


def convert_transfer_to_pacs008(
    mt103_api_url: str,
    ref_no: str,
    source_bank_name: str,
    destination_bank_name: str,
    source_owner: str,
    source_account: str,
    destination_owner: str,
    destination_account: str,
    amount: int | float,
    currency: str,
) -> dict:
    raw_mt103, uetr = build_mt103_message(
        ref_no,
        source_bank_name,
        destination_bank_name,
        source_owner,
        source_account,
        destination_owner,
        destination_account,
        amount,
        currency,
    )
    client = ensure_mt103_api(mt103_api_url)
    xml_output = client.convert_text(raw_mt103)

    out_dir = Path(__file__).resolve().parent / "pacs008"
    out_dir.mkdir(parents=True, exist_ok=True)
    safe_ref = re.sub(r"[^A-Za-z0-9._-]+", "_", ref_no or "transfer") or "transfer"
    mt103_path = out_dir / f"{safe_ref}.mt103"
    xml_path = out_dir / f"{safe_ref}_pacs008.xml"
    mt103_path.write_text(raw_mt103, encoding="utf-8")
    xml_path.write_text(xml_output, encoding="utf-8")
    return {
        "uetr": uetr,
        "mt103": raw_mt103,
        "xml": xml_output,
        "mt103_path": str(mt103_path),
        "xml_path": str(xml_path),
    }


def reset_terminal_color() -> None:
    try:
        if sys.stdout.isatty():
            sys.stdout.write(RESET_COLOR)
            sys.stdout.flush()
    except Exception:
        pass


def setup_green_terminal() -> None:
    """Aktifkan output hijau di Linux/macOS/Windows terminal."""
    if os.name == "nt":
        try:
            import ctypes

            kernel32 = ctypes.windll.kernel32
            handle = kernel32.GetStdHandle(-11)  # STD_OUTPUT_HANDLE
            mode = ctypes.c_uint32()
            if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                # ENABLE_VIRTUAL_TERMINAL_PROCESSING
                kernel32.SetConsoleMode(handle, mode.value | 0x0004)
        except Exception:
            pass

    if sys.stdout.isatty():
        atexit.register(reset_terminal_color)
        sys.stdout.write(GREEN)
        sys.stdout.flush()


class BankClient:
    def __init__(
        self,
        base_url: str,
        api_key: str | None = None,
        timeout: float = 15.0,
        mt103_api_url: str = DEFAULT_MT103_API_URL,
    ):
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.timeout = timeout
        self.mt103_api_url = mt103_api_url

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
            "User-Agent": "Layer2BankPythonCLI/1.0",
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
            raise BankApiError(f"Tidak dapat terhubung ke layer 2: {exc.reason}") from exc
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
            raise BankApiError("Daftar bank kosong dari API layer 2")
        return names

    def get_account(self, bank_name: str) -> dict:
        data = self._get_json("/api/mobile/account", {"bank": bank_name})
        if not data.get("success"):
            raise BankApiError(str(data.get("error") or "Gagal mengambil data rekening"))
        return data

    def get_history(self, bank_name: str) -> list[dict]:
        data = self._get_json("/api/mobile/history", {"bank": bank_name})
        if not data.get("success"):
            raise BankApiError(str(data.get("error") or "Gagal mengambil riwayat transaksi"))
        return data.get("transactions") or []

    def get_notifications(self, bank_name: str) -> dict:
        data = self._get_json("/api/mobile/notifications", {"bank": bank_name})
        if not data.get("success"):
            raise BankApiError(str(data.get("error") or "Gagal mengambil notifikasi"))
        return data

    def mark_notifications_read(self, bank_name: str) -> None:
        self._request_json("PATCH", "/api/mobile/notifications", params={"bank": bank_name})

    def delete_notifications(self, bank_name: str, notification_id: str | None = None) -> dict:
        params = {"bank": bank_name}
        if notification_id:
            params["id"] = notification_id
        data = self._request_json("DELETE", "/api/mobile/notifications", params=params)
        if not data.get("success"):
            raise BankApiError(str(data.get("error") or "Gagal menghapus notifikasi"))
        return data

    def get_rates(self) -> dict[str, float]:
        """Ambil kurs live yang sama dengan yang dipakai layer 2."""
        rates = dict(DEFAULT_EXCHANGE_RATES)
        try:
            data = self._get_json("/api/mobile/account", {"bank": "BCA"})
            raw_rates = data.get("rates") or {}
            parsed: dict[str, float] = {}
            for code in ("IDR", "USD", "EUR"):
                try:
                    value = float(raw_rates.get(code))
                except (TypeError, ValueError):
                    value = 0.0
                if value > 0:
                    parsed[code] = value
            if all(code in parsed for code in ("IDR", "USD", "EUR")):
                rates = parsed
        except Exception:
            pass
        return rates

    def transfer(
        self,
        source_bank: str,
        destination_bank: str,
        destination_account: str,
        destination_name: str,
        amount: int,
        sender_name: str,
        sender_account: str,
        currency: str = "IDR",
        admin_fee: int = 0,
        date: str | None = None,
    ) -> dict:
        payload = {
            "sourceBank": source_bank,
            "destinationBank": destination_bank,
            "destination": destination_account,
            "destinationName": destination_name,
            "amount": amount,
            "adminFee": admin_fee,
            "currency": currency.upper(),
            "type": "transfer",
            "senderName": sender_name,
            "senderAccount": sender_account,
            "skipMt103Conversion": True,
        }
        if date:
            payload["date"] = date
        data = self.post_json("/api/mobile/transfer", payload)
        if not data.get("success"):
            raise BankApiError(str(data.get("error") or "Transfer gagal"))
        return data


def format_rupiah(value: object) -> str:
    try:
        amount = int(round(float(value)))
    except (TypeError, ValueError):
        amount = 0
    sign = "-" if amount < 0 else ""
    return f"{sign}Rp. {abs(amount):,}".replace(",", ".")


def format_currency_amount(
    value: object,
    currency: str = "IDR",
    bank_name: str | None = None,
) -> str:
    """Format nominal sesuai formatCurrencyAmount di layer 2."""
    currency = (currency or "IDR").upper()
    try:
        amount = float(value or 0)
    except (TypeError, ValueError):
        amount = 0.0
    if amount.is_integer():
        number_text = f"{abs(int(amount)):,}"
    else:
        number_text = f"{abs(amount):,.2f}"
    if amount < 0:
        number_text = f"-{number_text}"

    is_deutsche = strip_s2s(bank_name or "").lower() == "deutsche bank"
    if not is_deutsche:
        # id-ID: ribuan pakai titik, desimal pakai koma
        number_text = number_text.replace(",", "_").replace(".", ",").replace("_", ".")

    if currency == "IDR":
        return f"Rp. {number_text} {currency}"
    symbol = {"USD": "$", "EUR": "€"}.get(currency, f"{currency} ")
    return f"{symbol}{number_text} {currency}"


def to_idr(amount: float | int, currency: str, rates: dict[str, float]) -> int:
    return int(round(float(amount) * float(rates.get(currency, 1))))


def strip_s2s(bank_name: str) -> str:
    if bank_name.lower().endswith("(s2s)"):
        return bank_name[:-5].strip()
    return bank_name


def format_bank_datetime(bank_name: str) -> str:
    """Format tanggal & jam mengikuti WibClock di layer 2."""
    is_deutsche = strip_s2s(bank_name).lower() == "deutsche bank"
    tz_name = "Europe/Berlin" if is_deutsche else "Asia/Jakarta"
    try:
        now = datetime.now(ZoneInfo(tz_name))
    except ZoneInfoNotFoundError:
        offset_hours = 1 if is_deutsche else 7
        now = datetime.now(timezone(timedelta(hours=offset_hours)))

    date_part = now.strftime("%d/%m/%Y")
    time_part = now.strftime("%H:%M:%S")
    if is_deutsche:
        tz_label = now.tzname() or "CET"
        return f"Date : {date_part}, Time: {time_part} {tz_label}"
    return f"Tanggal : {date_part}, Jam: {time_part} WIB"


def format_transaction_date_now(bank_name: str) -> str:
    """Tanggal transaksi otomatis mengikuti format bank di layer 2."""
    is_deutsche = strip_s2s(bank_name).lower() == "deutsche bank"
    tz_name = "Europe/Berlin" if is_deutsche else "Asia/Jakarta"
    try:
        now = datetime.now(ZoneInfo(tz_name))
    except ZoneInfoNotFoundError:
        offset_hours = 1 if is_deutsche else 7
        now = datetime.now(timezone(timedelta(hours=offset_hours)))

    if is_deutsche:
        tz_label = now.tzname() or "CET"
        return f"{now.strftime('%d/%m/%Y')}, {now.strftime('%H:%M:%S')} {tz_label}"
    return f"{now.day}/{now.month}/{now.year}, {now.strftime('%H.%M.%S')}"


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


def print_table(mode_label: str, bank_names: list[str], snapshot: dict[str, dict]) -> None:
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

    print()
    print("=" * 84)
    print(f"  LAYER 2 BANK - {mode_label.upper()}")
    print("=" * 84)
    for line in make_table_lines(headers, rows):
        print(line)
    print("=" * 84)


def print_detail(mode_label: str, bank_name: str, profile: dict) -> None:
    print()
    print("=" * 84)
    print(f"  DETAIL BANK - {mode_label.upper()}")
    print(f"  {format_bank_datetime(bank_name)}")
    print("=" * 84)
    print(f"  Bank          : {strip_s2s(bank_name)}")
    print(f"  Pemilik       : {profile.get('name') or '-'}")
    print(f"  No. Rekening  : {profile.get('account_number') or '-'}")
    print(f"  Saldo         : {format_rupiah(profile.get('balance', 0))}")
    print("=" * 84)
    print("  1. Transfer ke bank lain")
    print("  2. Refresh saldo")
    print("  3. Kembali ke daftar bank")
    print("  4. Inquiry / Riwayat transaksi")
    print("  5. Notifikasi")
    print("  0. Kembali ke menu utama")
    print("=" * 84)


def show_history(client: BankClient, mode_label: str, bank_name: str, api_bank: str) -> None:
    print()
    print("Memuat riwayat transaksi...")
    try:
        transactions = client.get_history(api_bank)
    except Exception as exc:
        print(f"Gagal mengambil riwayat transaksi: {exc}")
        ask("Tekan Enter untuk kembali...")
        return

    print()
    print("=" * 120)
    print(f"  INQUIRY DATA - RIWAYAT TRANSAKSI {strip_s2s(bank_name).upper()} ({mode_label.upper()})")
    print("=" * 120)
    if not transactions:
        print("  Belum ada riwayat transaksi.")
        print("=" * 120)
        ask("Tekan Enter untuk kembali...")
        return

    headers = ["No", "Tanggal", "Ref No", "Jenis", "Arah", "Rute Bank", "Nominal", "Total"]
    rows: list[list[str]] = []
    for index, tx in enumerate(transactions, start=1):
        currency = str(tx.get("currency") or "IDR").upper()
        amount = tx.get("displayAmount")
        if amount is None:
            amount = tx.get("amount", 0)
        total = tx.get("displayTotal")
        if total is None:
            total = tx.get("total", 0)
        source_bank = str(tx.get("sourceBank") or "-")
        dest_bank = str(tx.get("destinationBank") or "-")
        date = str(tx.get("date") or tx.get("createdAt") or "-")
        ref = str(tx.get("refNo") or tx.get("id") or "-")
        kind = "Remittance" if tx.get("type") == "remittance" else "Transfer"
        direction = str(tx.get("direction") or "")
        if direction not in ("in", "out"):
            for_bank = tx.get("forBank")
            direction = "in" if for_bank and for_bank != source_bank else "out"
        is_incoming = direction == "in"
        sign = "+" if is_incoming else "-"
        rows.append([
            str(index),
            date,
            ref,
            kind,
            "Masuk" if is_incoming else "Keluar",
            f"{source_bank} -> {dest_bank}",
            f"{sign} {format_currency_amount(amount, currency, bank_name)}",
            f"{sign} {format_currency_amount(total, currency, bank_name)}",
        ])

    for line in make_table_lines(headers, rows):
        print(line)
    print("=" * 130)
    ask("Tekan Enter untuk kembali...")


def notification_flow(client: BankClient, mode_label: str, bank_name: str, api_bank: str) -> str:
    """Tampilkan notifikasi bank dan opsi hapus satu / semua. Return 'back' atau 'exit'."""
    marked_read = False
    while True:
        print()
        print("Memuat notifikasi...")
        try:
            data = client.get_notifications(api_bank)
        except Exception as exc:
            print(f"Gagal mengambil notifikasi: {exc}")
            ask("Tekan Enter untuk kembali...")
            return "back"

        notifications = data.get("notifications") or []
        unread_count = int(data.get("unreadCount") or 0)
        if unread_count > 0 and not marked_read:
            try:
                client.mark_notifications_read(api_bank)
                marked_read = True
            except Exception:
                pass

        print()
        print("=" * 110)
        print(f"  NOTIFIKASI {strip_s2s(bank_name).upper()} ({mode_label.upper()})")
        print("=" * 110)
        if not notifications:
            print("  Belum ada notifikasi.")
            print("=" * 110)
            action = ask("0/b = kembali | q = keluar: ")
            if action is None:
                return "exit"
            value = action.strip().lower()
            if value in ("q", "exit", "quit", "keluar"):
                return "exit"
            if value in ("", "0", "b", "back", "menu", "kembali"):
                return "back"
            continue

        for index, notif in enumerate(notifications, start=1):
            is_incoming = str(notif.get("type") or "") == "in"
            type_label = "MASUK" if is_incoming else "KELUAR"
            sign = "+" if is_incoming else "-"
            title = str(notif.get("title") or "-")
            message = str(notif.get("message") or "-")
            date = str(notif.get("date") or notif.get("createdAt") or "-")
            try:
                amount_value = float(notif.get("amount") or 0)
            except (TypeError, ValueError):
                amount_value = 0.0
            print(f"  {index}. [{type_label}] {title} | {sign} {format_rupiah(amount_value)} | {date}")
            print(f"     {message}")
        print("=" * 110)
        action = ask("Pilih nomor untuk hapus | all = hapus semua | 0/b = kembali | q = keluar: ")
        if action is None:
            return "exit"
        value = action.strip().lower()

        if value in ("q", "exit", "quit", "keluar"):
            return "exit"
        if value in ("", "0", "b", "back", "menu", "kembali"):
            return "back"
        if value == "all":
            confirm = ask("Hapus semua notifikasi? (y/n) [0/b = batal]: ")
            if confirm is None:
                return "exit"
            answer = confirm.strip().lower()
            if answer in ("y", "ya", "yes"):
                try:
                    client.delete_notifications(api_bank)
                    print("  Semua notifikasi berhasil dihapus.")
                except Exception as exc:
                    print(f"  Gagal menghapus semua notifikasi: {exc}")
            continue
        if value.isdigit():
            selected = int(value)
            if 1 <= selected <= len(notifications):
                target = notifications[selected - 1]
                target_id = str(target.get("id") or "")
                try:
                    client.delete_notifications(api_bank, target_id)
                    print(f"  Notifikasi '{target.get('title') or '-'}' berhasil dihapus.")
                except Exception as exc:
                    print(f"  Gagal menghapus notifikasi: {exc}")
                continue
        print("Pilihan tidak valid.")
        marked_read = True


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
    print()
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

    print()
    print("=" * 110)
    print("  TRANSFER - PILIH BANK TUJUAN")
    print("=" * 110)
    for line in make_table_lines(headers, rows):
        print(line)
    print("=" * 110)
    print("  Pilih nomor tujuan, atau ketik langsung nomor rekening tujuan. 0/b = batal.")

    dest: dict | None = None
    while dest is None:
        raw_choice = ask("Pilih tujuan (0/b = batal): ")
        if raw_choice is None:
            return "exit"
        raw_choice = raw_choice.strip()
        if raw_choice in ("", "0", "b", "back", "batal"):
            return "back"
        dest, error = resolve_destination(raw_choice, destinations)
        if error:
            print(f"  {error}")

    source_owner = str(source_profile.get("name") or "-")
    source_account = str(source_profile.get("account_number") or "-")
    source_api_bank = f"{source_bank_name} (S2S)" if source_is_s2s else source_bank_name
    rates = client.get_rates()

    print()
    print(f"  Dari     : {source_mode_label} - {strip_s2s(source_bank_name)} - {source_owner} ({source_account})")
    print(f"  Ke       : {dest['mode_label']} - {strip_s2s(dest['bank_name'])} - {dest['name']} ({dest['account_number']})")
    print(f"  Saldo    : {format_rupiah(source_profile.get('balance', 0))}")
    print(f"  Kurs     : 1 USD = {format_rupiah(rates['USD'])} | 1 EUR = {format_rupiah(rates['EUR'])}")
    print()

    currency = "IDR"
    while True:
        raw_currency = ask("Mata uang [IDR/USD/EUR, Enter = IDR] (0/b = batal): ")
        if raw_currency is None:
            return "exit"
        currency_input = raw_currency.strip().lower()
        if currency_input in ("0", "b", "back", "batal"):
            return "back"
        if currency_input == "":
            currency = "IDR"
            break
        currency_map = {
            "1": "IDR",
            "idr": "IDR",
            "2": "USD",
            "usd": "USD",
            "3": "EUR",
            "eur": "EUR",
        }
        if currency_input in currency_map:
            currency = currency_map[currency_input]
            break
        print("  Mata uang tidak valid. Pilih IDR, USD, atau EUR.")

    if currency == "IDR":
        amount_example = "100000 / 100.000 / Rp 100.000"
    elif currency == "USD":
        amount_example = "100 / $100"
    else:
        amount_example = "100 / €100"

    amount: int | None = None
    while amount is None:
        raw_amount = ask(f"Nominal transfer ({currency}, contoh {amount_example}) [0/b = batal]: ")
        if raw_amount is None:
            return "exit"
        raw_amount = raw_amount.strip()
        if raw_amount in ("", "0", "b", "back", "batal"):
            return "back"
        if raw_amount.startswith("-"):
            print("  Nominal tidak valid. Masukkan angka lebih dari 0.")
            continue
        digits = re.sub(r"\D", "", raw_amount)
        if not digits or int(digits) <= 0:
            print("  Nominal tidak valid. Masukkan angka lebih dari 0.")
            continue
        amount = int(digits)

    rate = float(rates.get(currency, 1.0))
    total_idr = to_idr(amount, currency, rates)

    print("\nMengecek saldo sumber...")
    try:
        latest_data = client.get_account(source_api_bank)
        source_profile = latest_data.get("profile") or {}
        source_owner = str(source_profile.get("name") or "-")
        source_account = str(source_profile.get("account_number") or "-")
        source_balance = int(round(float(source_profile.get("balance") or 0)))
    except Exception as exc:
        print(f"Gagal mengecek saldo sumber: {exc}")
        ask("Tekan Enter untuk kembali...")
        return "back"

    if total_idr > source_balance:
        print()
        print("=" * 84)
        print("  SALDO TIDAK CUKUP")
        print("=" * 84)
        print(f"  Bank       : {source_mode_label} - {strip_s2s(source_bank_name)}")
        print(f"  Saldo      : {format_rupiah(source_balance)}")
        if currency == "IDR":
            print(f"  Transfer   : {format_rupiah(total_idr)}")
        else:
            print(f"  Transfer   : {format_currency_amount(amount, currency, source_bank_name)}")
            print(f"  Kurs       : 1 {currency} = {format_rupiah(rate)}")
            print(f"  Konversi   : {format_rupiah(total_idr)}")
        print(f"  Kurang     : {format_rupiah(total_idr - source_balance)}")
        print("=" * 84)
        ask("Tekan Enter untuk kembali...")
        return "back"

    date_example = (
        format_transaction_date_now(source_bank_name)
    )
    raw_date = ask(
        f"Tanggal & Jam (opsional, contoh {date_example}, Enter = otomatis) [0/b = batal]: "
    )
    if raw_date is None:
        return "exit"
    raw_date = raw_date.strip()
    if raw_date in ("0", "b", "back", "batal"):
        return "back"
    transaction_date = raw_date or format_transaction_date_now(source_bank_name)

    print()
    print("=" * 84)
    print("  KONFIRMASI TRANSFER")
    print("=" * 84)
    print(f"  Dari       : {source_mode_label} - {strip_s2s(source_bank_name)} - {source_owner} ({source_account})")
    print(f"  Ke         : {dest['mode_label']} - {strip_s2s(dest['bank_name'])} - {dest['name']} ({dest['account_number']})")
    print(f"  Tanggal    : {transaction_date}")
    print(f"  Mata Uang  : {currency}")
    print(f"  Nominal    : {format_currency_amount(amount, currency, source_bank_name)}")
    if currency != "IDR":
        print(f"  Kurs       : 1 {currency} = {format_rupiah(rate)}")
        print(f"  Konversi   : {format_rupiah(total_idr)}")
    print(f"  Biaya      : {format_currency_amount(0, currency, source_bank_name)}")
    print(f"  Total      : {format_currency_amount(amount, currency, source_bank_name)}")
    print(f"  Saldo      : {format_rupiah(source_balance)}")
    print("=" * 84)
    while True:
        confirm = ask("Lanjutkan transfer? (y/n) [0/b = batal]: ")
        if confirm is None:
            return "exit"
        answer = confirm.strip().lower()
        if answer in ("y", "ya", "yes"):
            break
        if answer in ("n", "no", "tidak", "0", "b", "back", "batal"):
            return "back"
        print("  Jawaban tidak valid. Masukkan y atau n (0/b = batal).")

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
            currency=currency,
            admin_fee=0,
            date=transaction_date,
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
    base_amount = result.get("amount", total_idr)
    base_total = result.get("total", base_amount)
    print()
    print("=" * 84)
    print("  TRANSFER BERHASIL")
    print("=" * 84)
    print(f"  Ref No     : {result.get('refNo', '-')}")
    print(f"  Tanggal    : {result.get('date', '-')}")
    print(f"  Dari       : {source_mode_label} - {strip_s2s(source_bank_name)} - {source_owner} ({source_account})")
    print(f"  Ke         : {dest['mode_label']} - {strip_s2s(dest['bank_name'])} - {dest['name']} ({dest['account_number']})")
    print(f"  Mata Uang  : {currency}")
    print(f"  Nominal    : {format_currency_amount(amount, currency, source_bank_name)}")
    if currency != "IDR":
        print(f"  Konversi   : {format_rupiah(base_amount)}")
    print(f"  Total      : {format_currency_amount(amount, currency, source_bank_name)}")
    if currency != "IDR":
        print(f"  Total IDR  : {format_rupiah(base_total)}")
    print(f"  Sisa Saldo : {format_rupiah(new_balance)}")
    print("=" * 84)

    ref_no = str(result.get("refNo") or f"TRF-{int(time.time())}")
    print("\nMengirim MT103 ke API konversi pacs.008...")
    try:
        converted = convert_transfer_to_pacs008(
            client.mt103_api_url,
            ref_no,
            source_bank_name,
            dest["bank_name"],
            source_owner,
            source_account,
            dest["name"],
            dest["account_number"],
            amount,
            currency,
        )
        print("  Status     : BERHASIL (HTTP 200)")
        print(f"  Endpoint   : POST {client.mt103_api_url}/api/v1/convert/text")
        print(f"  UETR       : {converted['uetr']}")
        print(f"  MT103      : {converted['mt103_path']}")
        print(f"  pacs.008   : {converted['xml_path']}")
    except Exception as exc:
        print("  Status     : GAGAL")
        print(f"  Error      : {exc}")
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
) -> str:
    """Tampilan detail bank + pilihan transfer. Return 'list', 'menu', atau 'exit'."""
    api_bank = f"{bank_name} (S2S)" if is_s2s else bank_name
    profile = initial_profile

    def get_profile() -> dict:
        data = client.get_account(api_bank)
        return data.get("profile") or {}

    while True:
        print_detail(mode_label, bank_name, profile)
        action = ask("Pilih aksi [0-5] (b = daftar bank, q = keluar): ")
        if action is None:
            return "exit"
        action = action.strip().lower()

        if action in ("0", "m", "menu", "kembali"):
            return "menu"
        if action in ("q", "exit", "quit", "keluar"):
            return "exit"
        if action in ("3", "b", "back"):
            return "list"
        if action in ("4", "h", "history", "inquiry", "riwayat"):
            show_history(client, mode_label, bank_name, api_bank)
            continue
        if action in ("5", "n", "notif", "notifikasi", "notification", "notifications"):
            result = notification_flow(client, mode_label, bank_name, api_bank)
            if result == "exit":
                return "exit"
            continue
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
            try:
                profile = get_profile()
            except Exception as exc:
                print(f"Gagal mengambil data saldo terbaru: {exc}")
            continue
        if action in ("2", "r", "refresh", ""):
            try:
                profile = get_profile()
                print("\nSaldo berhasil di-refresh.")
            except Exception as exc:
                print(f"\nGagal refresh saldo: {exc}")
            continue

        print("Pilihan tidak valid. Masukkan 1, 2, 3, 4, 5, atau 0.")


def show_menu() -> str | None:
    while True:
        print()
        print("=" * 84)
        print("  LAYER 2 BANK CLI - REALTIME BALANCE")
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


def live_mode(client: BankClient, choice: str) -> str:
    """Tampilkan daftar bank mode terpilih. Return 'menu' atau 'exit'."""
    is_s2s = choice == "2"
    mode_label = "Server to Server" if is_s2s else "Global Server"

    while True:
        print("\nMemuat data dari layer 2")
        try:
            bank_names = client.get_bank_list()
            snapshot = fetch_snapshot(client, bank_names, is_s2s)
        except Exception as exc:
            print(f"Gagal mengambil data dari {client.base_url}: {exc}")
            action = ask("Enter = coba lagi | 0/b = menu utama | q = keluar: ")
            if action is None or action.strip().lower() in ("q", "exit", "quit", "keluar"):
                return "exit"
            if action.strip().lower() in ("m", "b", "0", "menu", "kembali", "back"):
                return "menu"
            continue

        print_table(mode_label, bank_names, snapshot)

        while True:
            action = ask(f"Pilih nomor bank [1-{len(bank_names)}] | r = refresh | 0/b = menu utama | q = keluar: ")
            if action is None:
                return "exit"
            action = action.strip().lower()

            if action in ("m", "b", "0", "menu", "kembali", "back"):
                return "menu"
            if action in ("q", "exit", "quit", "keluar"):
                return "exit"
            if action in ("", "r", "refresh"):
                break  # refresh daftar bank
            if action.isdigit():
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
                    )
                    if detail_result == "menu":
                        return "menu"
                    if detail_result == "exit":
                        return "exit"
                    break  # kembali ke daftar bank dengan data terbaru
            print("Pilihan tidak valid. Masukkan nomor bank yang tersedia.")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Tampilkan saldo bank dan transfer dari layer 2 bank (Global Server / Server to Server)."
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_BASE_URL,
        help=f"Base URL layer 2 bank (default: {DEFAULT_BASE_URL})",
    )
    parser.add_argument(
        "--mt103-url",
        default=DEFAULT_MT103_API_URL,
        help=f"Base URL API konversi MT103 -> pacs.008 (default: {DEFAULT_MT103_API_URL})",
    )
    return parser.parse_args()


def main() -> None:
    setup_green_terminal()
    args = parse_args()
    api_key = os.environ.get("LAYER2_BANK_API_KEY") or os.environ.get("MOBILE_API_KEY")
    client = BankClient(args.url, api_key=api_key, mt103_api_url=args.mt103_url)

    while True:
        try:
            choice = show_menu()
        except KeyboardInterrupt:
            print("\nTerima kasih. Keluar.")
            return

        if choice is None:
            print("Terima kasih. Keluar.")
            return

        try:
            result = live_mode(client, choice)
        except KeyboardInterrupt:
            print()
            continue

        if result == "exit":
            print("Terima kasih. Keluar.")
            return


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nTerima kasih. Keluar.")
