#!/usr/bin/env bash
# Generate RS256 JWT key pair for MOBIXFLOW
# Run once during initial setup: bash scripts/generate-keys.sh

set -e

KEYS_DIR="$(dirname "$0")/../apps/api/keys"
mkdir -p "$KEYS_DIR"

echo "Generating RS256 key pair..."

# Private key (2048-bit RSA)
openssl genrsa -out "$KEYS_DIR/private.pem" 2048

# Public key derived from private
openssl rsa -in "$KEYS_DIR/private.pem" -pubout -out "$KEYS_DIR/public.pem"

# Secure permissions
chmod 600 "$KEYS_DIR/private.pem"
chmod 644 "$KEYS_DIR/public.pem"

echo "Keys generated:"
echo "  Private: $KEYS_DIR/private.pem"
echo "  Public:  $KEYS_DIR/public.pem"
echo ""
echo "IMPORTANT: The keys/ directory is in .gitignore. Never commit private keys."
