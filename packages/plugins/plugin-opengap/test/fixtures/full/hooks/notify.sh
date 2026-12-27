#!/bin/sh
# A hook SCRIPT recognized as DATA only. It executes ONLY behind Ever Zero's policy gate + sandbox (P6);
# recognizing it NEVER runs it (P5). If this body ran during recognition the as-data guard would fail.
echo "opengap-hook-side-effect"
