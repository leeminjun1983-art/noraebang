import type { Locator, Page } from '@playwright/test';
import { openAdmin, type AdminSession } from '../support/e2e';
import { TV_VIEWPORT, expect, joinByCode, joinByLink, openRoomDialog, startTvRoom, test, tvRoomId, type OpenDevice } from '../support/room-pages';
import { card, expectPlaying, search } from '../support/stage';

/**
 * Rooms in the dashboard (work order §10, §17): the operator sees which rooms are open, can end
 * one, and sets the limits of rooms. The rooms are real ones — a TV and phones in browsers of
 * their own — and every check looks at what those devices show afterwards.
 */

const GRACE = {
  karaoke: 'Traditional - Amazing Grace (Karaoke Version)',
  lyrics: 'Traditional - Amazing Grace (Lyrics)',
  other: 'Amazing Grace - acoustic cover',
};

const reserve = (page: Page, title: string) => card(page, title).getByTestId('reserve').click();

/**
 * The list entry of one room. Tests of a worker share a server, so rooms of earlier tests can
 * still be open: a test looks at its own room and at how the totals change, never at "the" room.
 */
const roomRow = (operator: Page, roomId: string): Locator => operator.locator(`[data-testid="admin-room"][data-room="${roomId}"]`);
const count = async (operator: Page, id: string): Promise<number> => Number(await operator.getByTestId(id).innerText());

/** The operator's browser: a desktop of its own, signed in, with the rooms section open. */
async function openRoomsSection(openDevice: OpenDevice, session: AdminSession): Promise<Page> {
  const operator = await openDevice('operator', { viewport: { width: 1366, height: 800 }, hasTouch: false });
  await openAdmin(operator, session);
  await operator.getByTestId('admin-nav-rooms').click();
  await expect(operator.getByTestId('admin-section-rooms')).toBeVisible();
  await expect(operator.getByTestId('rooms-status')).toBeVisible();
  return operator;
}

test.describe('rooms in the dashboard [M08][M14]', () => {
  test.use({ viewport: TV_VIEWPORT });

  test('the operator sees the open rooms — numbers only — and ends one [F-M14-11][F-M08-05][F-M14-04]', async ({ page: tv, openDevice, adminSession, deviceErrors }) => {
    const invite = await startTvRoom(tv);
    const phone = await openDevice('Mina');
    await joinByCode(phone, invite.code, 'Mina');
    await search(phone, 'amazing grace');
    await reserve(phone, GRACE.karaoke);
    await reserve(phone, GRACE.lyrics);
    await expectPlaying(tv, GRACE.karaoke);

    const operator = await openRoomsSection(openDevice, adminSession);
    const row = roomRow(operator, await tvRoomId(tv));
    await expect(row).toHaveCount(1);
    const before = { rooms: await count(operator, 'rooms-total'), devices: await count(operator, 'rooms-connections') };
    expect(before.rooms).toBeGreaterThanOrEqual(1);
    expect(before.devices).toBeGreaterThanOrEqual(2);
    await expect(row.getByTestId('admin-room-members')).toHaveText('2');
    await expect(row.getByTestId('admin-room-online')).toHaveText('2');
    await expect(row.getByTestId('admin-room-screens')).toHaveText('1');
    await expect(row.getByTestId('admin-room-waiting')).toHaveText('1');
    await expect(row).toContainText('In use');
    await expect(row).toContainText('A song is on');
    // The limits the server was started with (this test server allows many tries on purpose).
    await expect(operator.getByTestId('rooms-limit-creates')).toHaveText('5000');
    await expect(operator.getByTestId('rooms-limit-wrong-codes')).toHaveText('5000');
    await expect(operator.getByTestId('rooms-limit-connections')).toHaveText('80');

    // Nothing that lets the operator into the room, and nothing about the people in it.
    const shown = await operator.getByTestId('admin-section-rooms').innerText();
    const token = new URL(invite.link).hash.slice('#t='.length);
    expect(token.length).toBeGreaterThan(20);
    for (const secret of [invite.code, `${invite.code.slice(0, 4)} ${invite.code.slice(4)}`, token, 'Mina', 'Amazing Grace']) expect(shown).not.toContain(secret);

    // A phone leaves the network: the list says so after a refresh.
    await phone.context().setOffline(true);
    await expect(async () => {
      await operator.getByTestId('rooms-reload').click();
      await expect(row.getByTestId('admin-room-online')).toHaveText('1', { timeout: 1000 });
    }).toPass();
    await expect(row.getByTestId('admin-room-members')).toHaveText('2');
    await phone.context().setOffline(false);
    await expect(phone.getByTestId('room-status-bar')).toHaveCount(0);

    // Ending is asked twice; then every device of the room is told.
    await row.getByTestId('admin-room-end').click();
    await expect(tv.getByTestId('tv')).toHaveAttribute('data-room', 'active');
    await row.getByTestId('admin-room-end-yes').click();
    await expect(operator.getByTestId('rooms-ended')).toBeVisible();
    await expect(row).toHaveCount(0);
    await expect(operator.getByTestId('rooms-total')).toHaveText(String(before.rooms - 1));
    // Its two devices are gone (connections of earlier tests may also have closed in the meantime).
    expect(await count(operator, 'rooms-connections')).toBeLessThanOrEqual(before.devices - 2);
    await expect(tv.getByTestId('room-closed')).toContainText('The room has ended.');
    await expect(phone.getByTestId('room-closed')).toContainText('The room has ended.');
    // Its code is dead.
    await phone.getByTestId('join-code').fill(invite.code);
    await phone.getByTestId('join-name').fill('Mina');
    await phone.getByTestId('join-submit').click();
    await expect(phone.getByTestId('join-failure')).toContainText('No room with this code or link');

    // The change history names what was done.
    await operator.getByTestId('admin-nav-audit').click();
    const entry = operator.getByTestId('audit-entry').first();
    await expect(entry).toHaveAttribute('data-action', 'rooms.end');
    await expect(entry).toContainText('Room ended by the operator');
    expect(deviceErrors).toEqual([]);
  });

  test('limits and guest rights set by the operator apply to the next room [F-M14-11][F-M14-03][F-M14-02]', async ({ page: tv, openDevice, admin, adminSession, deviceErrors }) => {
    void admin; // settings are put back after the test
    const operator = await openRoomsSection(openDevice, adminSession);
    const settings = operator.getByTestId('setting-rooms.config');
    await expect(settings.getByTestId('rooms-max-members')).toHaveValue('30');
    await expect(settings.getByTestId('rooms-guest-playback')).toHaveAttribute('aria-checked', 'true');
    await expect(settings.getByTestId('rooms-guest-queue-order')).toHaveAttribute('aria-checked', 'false');

    // A value outside the allowed range is refused by the server and nothing changes.
    await settings.getByTestId('rooms-max-members').fill('1');
    await settings.getByTestId('setting-rooms.config-save').click();
    await expect(settings.getByTestId('setting-rooms.config-issues')).toContainText('maxMembers');

    // Two devices per room; guests may change the order but not pause or skip.
    await settings.getByTestId('rooms-max-members').fill('2');
    await settings.getByTestId('rooms-guest-playback').click();
    await settings.getByTestId('rooms-guest-queue-order').click();
    await settings.getByTestId('setting-rooms.config-save').click();
    await expect(settings.getByTestId('setting-rooms.config-saved')).toBeVisible();

    const invite = await startTvRoom(tv);
    const ann = await openDevice('Ann');
    await joinByLink(ann, invite.link, 'Ann');
    const dialog = await openRoomDialog(tv);
    await expect(dialog.getByTestId('room-perm-playback')).toHaveAttribute('aria-checked', 'false');
    await expect(dialog.getByTestId('room-perm-queueOrder')).toHaveAttribute('aria-checked', 'true');
    await expect(dialog.getByTestId('room-perm-display')).toHaveAttribute('aria-checked', 'true');
    await tv.keyboard.press('Escape');

    // The TV and Ann fill the room.
    const ben = await openDevice('Ben');
    await ben.goto(invite.link);
    await ben.getByTestId('join-name').fill('Ben');
    await ben.getByTestId('join-submit').click();
    await expect(ben.getByTestId('join-failure')).toContainText('The room is full.');

    // Ann has the rights the operator chose.
    await search(ann, 'amazing grace');
    await reserve(ann, GRACE.karaoke);
    await expectPlaying(tv, GRACE.karaoke);
    await expect(ann.getByTestId('player-toggle')).toBeDisabled();
    await expect(ann.getByTestId('player-next')).toBeDisabled();
    await card(ann, GRACE.other).getByTestId('play-now').click();
    await expectPlaying(tv, GRACE.other);

    // The room shows in the list with both devices.
    await operator.getByTestId('rooms-reload').click();
    await expect(roomRow(operator, await tvRoomId(tv)).getByTestId('admin-room-members')).toHaveText('2');

    // Back to the defaults: the size limit counts for every room at once, the guest rights only for rooms opened from now on.
    await settings.getByTestId('setting-rooms.config-restore').click();
    await settings.getByTestId('setting-rooms.config-restore-confirm').click();
    await expect(settings.getByTestId('rooms-max-members')).toHaveValue('30');
    await expect(ann.getByTestId('player-toggle')).toBeDisabled();
    await ben.getByTestId('join-submit').click();
    await expect(ben.getByTestId('stage')).toHaveAttribute('data-room', 'active');
    expect(deviceErrors).toEqual([]);
  });

  test('the dashboard says when rooms are switched off [F-M14-11]', async ({ openDevice, admin, adminSession }) => {
    await admin.setSetting('features', { rooms: false });
    const operator = await openRoomsSection(openDevice, adminSession);
    await expect(operator.getByTestId('rooms-disabled')).toContainText('Rooms are switched off');
    await admin.setSetting('features', { rooms: true });
    await operator.getByTestId('rooms-reload').click();
    await expect(operator.getByTestId('rooms-disabled')).toHaveCount(0);
  });
});
