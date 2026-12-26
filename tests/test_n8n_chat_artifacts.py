import json
import re
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT_DIR / "public"


class TestN8nChatArtifacts(unittest.TestCase):
    """Pruebas de integridad de archivos, configuración y ausencia de secretos en n8n-chat-web."""

    def test_required_files_exist(self):
        expected = [
            ROOT_DIR / "server.js",
            ROOT_DIR / "package.json",
            ROOT_DIR / "chat-n8n.service",
            ROOT_DIR / ".env.example",
            ROOT_DIR / "README.md",
            ROOT_DIR / "CHANGELOG.md",
            ROOT_DIR / "LICENSE",
            ROOT_DIR / ".gitignore",
            PUBLIC_DIR / "index.html",
            PUBLIC_DIR / "style.css",
            PUBLIC_DIR / "chat.js",
        ]
        for path in expected:
            with self.subTest(file=str(path.relative_to(ROOT_DIR))):
                self.assertTrue(path.is_file(), f"Falta archivo requerido: {path}")
                self.assertGreater(path.stat().st_size, 0, f"Archivo vacío: {path}")

    def test_package_json_valid_and_has_dependencies(self):
        pkg = json.loads((ROOT_DIR / "package.json").read_text(encoding="utf-8"))
        self.assertEqual(pkg["name"], "n8n-chat-web")
        self.assertIn("express", pkg["dependencies"])
        self.assertIn("ws", pkg["dependencies"])
        self.assertIn("start", pkg["scripts"])

    def test_server_endpoints_and_sanitized_default_webhook(self):
        server_code = (ROOT_DIR / "server.js").read_text(encoding="utf-8")
        self.assertIn("/n8n-callback", server_code)
        self.assertIn("/api/health", server_code)
        self.assertIn("REEMPLAZAR-CON-MI-PATH-REAL", server_code)

        service_text = (ROOT_DIR / "chat-n8n.service").read_text(encoding="utf-8")
        self.assertIn("REEMPLAZAR-CON-MI-PATH-REAL", service_text)

    def test_no_private_ips_or_secret_files_present(self):
        self.assertFalse((ROOT_DIR / ".env").exists())
        self.assertFalse((ROOT_DIR / ".env.local").exists())

        private_ip = re.compile(r"\b(?:10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)\b")
        for path in [ROOT_DIR / "server.js", ROOT_DIR / "chat-n8n.service", PUBLIC_DIR / "chat.js"]:
            content = path.read_text(encoding="utf-8")
            self.assertIsNone(private_ip.search(content), f"IP privada detectada en {path.name}")


if __name__ == "__main__":
    unittest.main()
