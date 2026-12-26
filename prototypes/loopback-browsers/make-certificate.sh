#!/usr/bin/env bash
# Writes a throwaway CA and a certificate for 127.0.0.1 into the directory $1.
set -euo pipefail
mkdir -p "$1"
cd "$1"
export MSYS2_ARG_CONV_EXCL="/CN"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 30 -keyout ca.key -out ca.pem -subj "/CN=Loopback prototype CA"
openssl req -newkey rsa:2048 -nodes -sha256 -keyout provider.key -out provider.csr -subj "/CN=127.0.0.1"
printf 'subjectAltName=IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n' > extensions.txt
openssl x509 -req -sha256 -days 30 -in provider.csr -CA ca.pem -CAkey ca.key -CAcreateserial -extfile extensions.txt -out provider.pem
