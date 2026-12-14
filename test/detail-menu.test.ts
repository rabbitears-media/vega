// The More list: which entries each subject offers to whom.
import {moreMenu, title} from '../src/app/menu';

const titles = (o: Parameters<typeof moreMenu>[0]) => moreMenu(o).flat().map(title);

test('a kid sees only the entries that touch no one else’s lists', () => {
  const t = titles({subject: 'movie', adult: false, inProgress: false, hasProgress: false});
  expect(t).not.toContain('Add to playlist');
});

test('an adult sees Add to playlist; progress adds Start over and Dismiss', () => {
  const idle = titles({subject: 'movie', adult: true, inProgress: false, hasProgress: false});
  const going = titles({subject: 'movie', adult: true, inProgress: true, hasProgress: false});
  expect(idle).toContain('Add to playlist');
  expect(idle).not.toContain('Dismiss');
  expect(going).toEqual(expect.arrayContaining(['Add to playlist', 'Start over', 'Dismiss']));
});

test('Watch together follows Start over and Dismiss on a title it can open on, and nowhere else', () => {
  expect(
    moreMenu({subject: 'movie', adult: false, inProgress: true, watchTogether: true})[0].map(title),
  ).toEqual(['Start over', 'Dismiss', 'Watch together']);
  expect(titles({subject: 'episode', adult: true, watchTogether: false})).not.toContain(
    'Watch together',
  );
  expect(titles({subject: 'season', adult: true, watchTogether: true})).not.toContain(
    'Watch together',
  );
});
