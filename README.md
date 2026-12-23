# 麻将 Mahjong

A four-player Chinese mahjong table you can open in a browser. People on the same Wi-Fi join with a room code. Empty seats can be filled by the computer.

The rules are 推倒胡: four sets and a pair, seven pairs, or thirteen orphans. Chi only from the player on your left. A self-draw is paid by the other three players. A discard is paid by the person who threw it. Scores cap at 6 fan.

## Play

```bash
npm install
npm start
```

On this computer, open http://localhost:3000.

The terminal also prints an address like `http://192.168.x.x:3000`. Other phones and laptops on the same Wi-Fi open that address, enter the room code, and sit down. If macOS asks to allow incoming connections for Node, choose Allow.

- **Create room** to host. Add computers for empty seats, then start.
- **Join** with the four-letter code.
- **Practice** to sit down immediately against three computers.

## How to play

You are always at the bottom of the table. On your turn, click a tile to lift it, then click it again to discard. The tile you just drew sits apart on the right.

When someone discards, you may see:

| Button | Meaning |
| --- | --- |
| 吃 Chi | Take it to finish a run. Only from the player on your left. |
| 碰 Pong | Take it with a pair from your hand. |
| 杠 Kong | Take it with three of a kind, or declare four in your own hand. You draw a replacement. |
| 胡 Hu | Win. |
| 过 Pass | Let the tile go. |

A win beats a pong, and a pong beats a chi. The closest player in turn order wins a tie.

Turn on 提示 to mark discards that move you toward a ready hand. The tip only counts tiles you can already see.

## Scoring

Payment for one fan is 8 points. Each extra fan doubles it, up to 6 fan (256 points).

- 自摸: each of the other players pays.
- 点炮 or 抢杠: the player who provided the tile pays.
- 庄家 continues as dealer after winning or after a draw. Otherwise the deal passes left.
