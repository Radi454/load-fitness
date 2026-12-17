# Intake notes - what the app side received (media lane)

The record the media lane keeps when a delivered file and the app's copy of it are not the same
bytes. Nothing here changes an approved page: a page that shipped stays the bytes that were
reviewed.

## 17 Dec - batch one's masters arrive in a second encode

The 07:47 delivery bundle (`grid-batch-full`, head `2b09a1c`) carries `media/exercise-grids-batch1/`
with 28 masters, including the 19 batch-one pages that were delivered and shipped on 17 Dec at 06:43.
They are not the same files.

| page | delivered + shipped (in the sheet) | in the 07:47 bundle |
|---|---|---|
| barbell-squat-v1 | 281,218 bytes, 405 colours, md5 `92e45ad1f266dcedbae0afb09f04f224` | 439,494 bytes, 49,078 colours, md5 `51ee9d4d04bb7c2a85f79a37d2db7c2c` |
| wide-squat-v1 | 299,359 bytes, md5 `0545473967075454eb514f1770153059` | 449,022 bytes, md5 `c583815291075de3799d3585cbd8b883` |
| barbell-lunge-v1 | 250,839 bytes | 401,559 bytes, md5 `871b2ec18b87277f492c963cf72425b1` |
| sumo-squat-v4 | 224,026 bytes | 335,122 bytes, md5 `608411b45a0d4717d915bb8f52f273f3` |

The artwork is the same; the encode is not. The shipped files are the quantised ones, and the delivery
CSV that travelled with them (`source-art/grids/MANIFEST-batch1.csv`) records their md5s. The bundle's
own `MANIFEST.md` records the heavier ones - two manifests, two numbers, one page.

The masters in the sheet were **not** replaced. Swapping them would put an encode nobody reviewed on a
page that was already approved and shipped. If the set is ever re-exported as one encode, it is a
delivery, not a substitution.

## 17 Dec - the nine-page batch has no panel proof and no manifest row

The same bundle carries the nine pages of the second delivery (`ab-rollout`, `air-bike`,
`cable-crunch`, `crunch`, `decline-crunch`, `incline-dumbbell-press`, `leg-raise`,
`one-arm-dumbbell-row`, `reverse-grip-row`), and two things are missing that the first delivery had:

- no `panels/` directory, so the check that caught the swapped master - the delivered panel file
  compared to rows 0-440 of the master as pixels - could not be run. What is proven instead is weaker:
  each cut panel is the master's own pixels, and the contract is measured on the master.
- no row for any of the nine in the bundle's `MANIFEST.md`, so there is no sender md5 to hold them to.

The nine passed every measurement (1728x517, bit 8, colour type 2, flat #ECECEC, deepest ink 405-406,
zero ink within 8 px of the cuts, three panels with a figure, caption band a57c2eb13407) and the faces
were compared by eye against the approved character. They are in the sheet on that evidence, and the
weaker proof is recorded rather than presented as the stronger one.
