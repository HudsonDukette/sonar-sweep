# Sonar Sweep

A dark deep-sea arcade game for the browser. Black water, one small sub, and a sonar ping that briefly outlines rocks, mines, drifting lanterns, battery cells and the exit hatch. 27 short dives plus an Endless Descent mode. Version 1.2. All art is drawn in code on a canvas and all sound is generated in code with WebAudio.

## Run

Unzip `sonar-sweep.zip` into a folder and open `index.html` in a modern browser. No build step, no install, no network. It also runs offline.

## Controls

- Tap or hold the water: sonar ping. Holding repeats the ping.
- Drag left or right: steer.
- Left / Right arrow keys or A / D: steer.
- Space: ping.
- Enter: confirm the main button on the title, pause and result screens.
- P or Escape: pause. M: mute (the setting is saved).
- Touch screens: steer pads appear at the bottom corners. Tap or hold the water to ping.

The sub always moves forward. Grabbing a battery cell refills light. The light drains over time, and if it reaches zero the dive ends. Rocks and mines cost hull. Three hits and the hull gives out.

## Stars and saving

Each dive gives up to three stars: one for reaching the hatch, plus one each for finishing under par time, collecting every cell, and taking no hits. Stars, best times, unlocked dives, Endless best score and the mute setting are saved in the browser's localStorage.

## Files

- `index.html`, `game.js` - the game (these two files are all that is inside `sonar-sweep.zip`)
- `PAGE.md` - itch.io page description
- `cover.png` - 630x500 store cover, drawn by the game code
- `screenshots/` - five 1280x720 screenshots from the running game
- `sonar-sweep.zip` - game files only, unzip and open `index.html`
