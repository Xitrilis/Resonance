.PHONY: build test

build:
	bash src/build.sh

test:
	plutil -lint src/Info.plist
	bash -n src/build.sh
	node --check src/web/studio.js
	node --check src/web/provider.js
	node --test tests/test-resonance.cjs
