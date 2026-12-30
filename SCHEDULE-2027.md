# 2027 LTG schedule for review

Unpublished proposal based on the [ESPN PGA Tour calendar](https://site.api.espn.com/apis/site/v2/sports/golf/pga/scoreboard?dates=2027).
Recheck names, dates and IDs before publication. Dates are tournament start dates.

The draft includes all four majors and all three FedExCup events. It omits
Zurich and the Ryder Cup per the owner. It proposes ending at the TOUR Championship,
skipping four opposite-field events listed below. Per KY, keep GO by Raymond
James on August 5 and allow uneven segments. The proposal has 31 events in
segments of 10, 10 and 11. The event list and segment boundaries await final review.

## Segment 1

| Start | Tournament | ESPN ID |
|---|---|---|
| 2027-01-21 | The American Express | 401916371 |
| 2027-01-27 | The Sentry | 401916372 |
| 2027-02-04 | AT&T Pebble Beach Pro-Am | 401916373 |
| 2027-02-11 | WM Phoenix Open | 401916374 |
| 2027-02-18 | The Genesis Invitational | 401916375 |
| 2027-02-25 | Cognizant Classic in The Palm Beaches | 401916377 |
| 2027-03-04 | Cadillac Championship | 401916378 |
| 2027-03-11 | THE PLAYERS Championship | 401916379 |
| 2027-03-18 | Arnold Palmer Invitational pres. by Mastercard | 401916380 |
| 2027-03-25 | Texas Children's Houston Open | 401916381 |

## Segment 2

| Start | Tournament | ESPN ID |
|---|---|---|
| 2027-04-01 | Valero Texas Open | 401916382 |
| 2027-04-08 | Masters Tournament | 401916383 |
| 2027-04-15 | RBC Heritage | 401916384 |
| 2027-04-29 | THE CJ CUP Byron Nelson | 401916386 |
| 2027-05-06 | Valspar Championship | 401916387 |
| 2027-05-13 | Truist Championship | 401916388 |
| 2027-05-20 | PGA Championship | 401916390 |
| 2027-05-27 | Charles Schwab Challenge | 401916391 |
| 2027-06-03 | the Memorial Tournament pres. by Workday | 401916392 |
| 2027-06-10 | RBC Canadian Open | 401916393 |

## Segment 3

| Start | Tournament | ESPN ID |
|---|---|---|
| 2027-06-17 | U.S. Open | 401916394 |
| 2027-06-24 | Travelers Championship | 401916395 |
| 2027-07-01 | John Deere Classic | 401916396 |
| 2027-07-08 | Genesis Scottish Open | 401916397 |
| 2027-07-15 | The Open | 401916399 |
| 2027-07-22 | 3M Open | 401916401 |
| 2027-07-29 | Sompo Championship | 401916402 |
| 2027-08-05 | GO by Raymond James | 401916403 |
| 2027-08-12 | FedEx St. Jude Championship | 401916404 |
| 2027-08-19 | BMW Championship | 401916405 |
| 2027-08-26 | TOUR Championship | 401916406 |

## Opposite-field events outside this draft

| Start | Opposite-field event | Main event in the draft |
|---|---|---|
| 2027-02-18 | Puerto Rico Open | The Genesis Invitational |
| 2027-05-13 | ONEflight Myrtle Beach Classic | Truist Championship |
| 2027-07-08 | ISCO Championship | Genesis Scottish Open |
| 2027-07-15 | Corales Puntacana Championship | The Open |

## Recheck before publication

The application and database still cap published segments at ten events.
The approved draft exception is reviewable here. Publishing an eleven-event
segment will require a matching application change and database migration.


Run `node scripts/check-calendar.js` from the backend root to compare this draft
with ESPN. Optionally pass a saved 2027 scoreboard JSON file as the first argument.
This checks segment sizes, event identities, dates, ordering, overlaps and playoff
coverage without database access. It cannot verify competition formats, odds,
tee times, roster availability after previous uses or owner approval.
The 70-, 50- and 30-player roster tests use synthetic fields.
