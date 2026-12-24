# El Capitan Dice

An original roll-and-mark dice game for two to ten players, each on their own phone. No login: friends scan a QR code or type a room code.

It is a plain web page with no server of its own, so any static host works, including GitHub Pages.

- `engine.js` holds the rules, `app.js` the screens, `net.js` the connection between phones.
- Moves travel through three free public message relays (EMQX, HiveMQ and Mosquitto), encrypted with a key made from the room code. One relay is enough to play. They come with no uptime promise.
- Every phone at the table holds the whole game, so a table survives any phone dropping out, including the one that started it. It waits for a missing player, who can come back on the same phone or a new one.
- `v1/` is the first version of the game, kept so tables started with its rules can finish. The game sends those tables there.
- `lib/` holds MQTT.js and qrcode-generator, both MIT licensed.

`node test/engine.test.js` checks the rules.
