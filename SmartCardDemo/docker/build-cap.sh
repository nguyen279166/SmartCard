#!/bin/sh
# Builds the CAP inside the cap-builder container.
# Mounts: /src (SmartCardDemo, read-only), /opt/jcdk-tools (Oracle tools, read-only), /cap (output volume).
set -eu
TOOLS=/opt/jcdk-tools
WORK=$(mktemp -d)
mkdir -p "$WORK/bin" "$WORK/out/SmartCardDemo"
javac -g --release 8 -Xlint:-options -nowarn -encoding UTF-8 \
  -cp "$TOOLS/lib/api_classic-3.1.0.jar:$TOOLS/lib/api_classic_annotations-3.1.0.jar" \
  -d "$WORK/bin" $(find /src/src -name '*.java')
# Same converter config Eclipse uses, with its relative paths replaced by absolute ones.
sed -e 's/^\xEF\xBB\xBF//' \
    -e "s#\"outputDir\":\"../deliverables\\\\\\\\SmartCardDemo\"#\"outputDir\":\"$WORK/out/SmartCardDemo\"#" \
    -e "s#\"outputDir\":\"../deliverables\"#\"outputDir\":\"$WORK/out\"#" \
    -e "s#\"baseDir\":\"../bin\"#\"baseDir\":\"$WORK/bin\"#" \
    /src/configurations/SmartCardDemo.json > "$WORK/converter.json"
java -cp "$TOOLS/lib/commons-cli-1.9.0.jar:$TOOLS/lib/jctasks_tools.jar:$TOOLS/lib/json.jar:$TOOLS/lib/tools.jar" \
  -Djc.home="$TOOLS" com.sun.javacard.converter.Main -config "$WORK/converter.json"
cp "$WORK/out/SmartCardDemo/javacard/SmartCardDemo.cap" /cap/SmartCardDemo.cap
echo "CAP written to /cap/SmartCardDemo.cap"
