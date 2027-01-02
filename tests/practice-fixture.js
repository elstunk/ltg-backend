import { practiceTiers } from '../src/lib/practice.js';

export function practiceFixture() {
  const golfers = Array.from({length:12}, (_,i) => ({id:'practice'+i,name:'Practice Golfer '+i}));
  const fixture = {
    key:'test-practice',title:'Historical Practice Open',source:'https://example.invalid',
    golfers,opponents:Array.from({length:11},(_,i) => 'Practice Team '+(i+1)),
    rounds:Array.from({length:4},(_,round) => Object.fromEntries(golfers.map((g,i) => [g.id,65+round+i])))
  };
  const tiers = practiceTiers(fixture);
  const missing = golfers.find(g => tiers[g.id] === 'A').id;
  delete fixture.rounds[2][missing];
  delete fixture.rounds[3][missing];
  fixture.finishes = Object.fromEntries(golfers.filter(g => g.id !== missing).map((g,i) => [g.id,i+1]));
  return fixture;
}
