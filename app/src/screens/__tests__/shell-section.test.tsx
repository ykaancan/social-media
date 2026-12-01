import { memberAccount } from '../../api/testing';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import React from 'react';
import { AppState } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ApiError, ApiProvider, type ApiClient, type SectionDetail } from '../../api';
import { MockApi } from '../../api/mock';
import { ToastHost } from '../../components/patterns';
import { initI18n, setLocale, t } from '../../i18n';
import { RootNavigator } from '../../navigation';
import { getPref, PREF_KEYS, setPref } from '../../prefs';
import { clearTokens, SessionProvider, useSession, type SessionValue } from '../../session';
import { EventColorProvider, ThemeProvider } from '../../theme';

/**
 * The four tab roots and the section page, driven through the real navigator so
 * the parts that only exist in composition are covered: the tab bar, the push
 * onto the root stack, and the session the screens read.
 *
 * What these tests really guard is honesty. Every screen here is empty because
 * the data does not exist yet, and each test asserts that the app says so
 * rather than filling the space — no "0 on the wall", no enabled button that
 * leads nowhere, no roster longer than the server sent.
 */

initI18n();

const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

/** Reaches the session from inside the tree so the test can drive onboarding. */
function Driver({ into }: { into: { current: SessionValue | null } }) {
  into.current = useSession();
  return null;
}

async function mount(api: ApiClient) {
  const session: { current: SessionValue | null } = { current: null };

  // Inside `act` because the session boots on mount: `loadTokens()` resolves a
  // tick later and dispatches, which React otherwise warns about.
  await act(async () => {
    render(
      // gesture-handler 3 requires every GestureDetector (the queue's Swipe)
      // to sit under GestureHandlerRootView, as App.tsx does in the real app.
      <GestureHandlerRootView>
        <SafeAreaProvider initialMetrics={METRICS}>
          <ThemeProvider>
            <EventColorProvider>
              <ApiProvider api={api}>
                <SessionProvider>
                  <ToastHost>
                    <Driver into={session} />
                    <RootNavigator />
                  </ToastHost>
                </SessionProvider>
              </ApiProvider>
            </EventColorProvider>
          </ThemeProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>,
    );
  });

  return () => session.current as SessionValue;
}

/**
 * Registers, opens the confirmation link [D18], sends a profile [D14] and gives
 * the account an approved membership in ESN Türkiye with section Ankara [D15] —
 * the shell plus the state every account had before T-3.
 */
async function signInApproved(api: ApiClient) {
  const s = await mount(api);
  const mock = api as MockApi;

  await waitFor(() => expect(s().phase).toBe('signedOut'));
  await act(async () => {
    await s().register({ email: 'deniz@example.com', password: 'sekizkarakter' });
    mock.confirmEmail('deniz@example.com');
    await s().refreshMe();
    await s().submitProfile({
      name: 'Deniz Aksoy',
      bio: 'Board member at ESN Ankara.',
    });
    mock.addMember('esn-tr', 'deniz@example.com', 'ankara');
    await s().refreshMe();
  });
  await waitFor(() => expect(s().me?.status).toBe('active'));

  return s;
}

const approvedApi = () => new MockApi({ latencyMs: 0 });

it('opens a private board reply, sends, reveals and blocks through the real navigator',async()=>{
  const {api,eventId}=await openLiveBoardWithQueuedPost();
  await act(async()=>{await api.approvePosts(eventId,['post-1']);});
  await waitFor(()=>expect(screen.getByTestId('board-post-1-reply')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('board-post-1-reply'));
  await fireEvent.changeText(screen.getByTestId('reply-text'),'A private first reply');
  await fireEvent.press(screen.getByTestId('reply-send'));
  await waitFor(()=>expect(screen.getByTestId('thread-origin')).toBeTruthy());
  expect(screen.getByText('A private first reply')).toBeTruthy();expect(screen.queryByTestId('tab-threads')).toBeNull();
  await fireEvent.changeText(screen.getByTestId('thread-text'),'Another private message');
  await fireEvent.press(screen.getByTestId('thread-send'));
  await waitFor(()=>expect(screen.getByText('Another private message')).toBeTruthy());
  await fireEvent.changeText(screen.getByTestId('thread-text'),'Another private message');
  await fireEvent.press(screen.getByTestId('thread-send'));
  await waitFor(()=>expect(screen.getAllByText('Another private message')).toHaveLength(2));
  await fireEvent.press(screen.getByTestId('thread-more'));await fireEvent.press(screen.getByTestId('more-reveal'));
  await fireEvent.press(screen.getByTestId('confirm-action'));
  await waitFor(()=>expect(screen.queryByTestId('confirm-sheet')).toBeNull());
  const thread=(await api.getThreads()).threads[0];
  expect((await api.getThread(thread.id)).messages[0].sender.level).toBe('anonymous');
  expect((await api.getThread(thread.id)).canReveal).toBe(false);
  await fireEvent.press(screen.getByTestId('thread-more'));expect(screen.queryByTestId('more-reveal')).toBeNull();
  await fireEvent.press(screen.getByTestId('more-block'));await fireEvent.press(screen.getByTestId('confirm-action'));
  await waitFor(()=>expect(screen.getByTestId('threads-empty')).toBeTruthy());
  expect(screen.queryByTestId('thread-origin')).toBeNull();
});

it('shows a real unread thread badge and clears it on opening the conversation',async()=>{
  const appState=AppState.currentState;AppState.currentState='active';
  try {
  const api=approvedApi();await signInApproved(api);
  await waitFor(()=>expect(screen.getByTestId('events-empty')).toBeTruthy());
  await act(async()=>{
    const event=await api.createEvent({organisationId:'esn-tr',name:'Thread test',scope:'section',cover:'coral',boardMode:'post_immediately',startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString()});
    await api.sendBoardPost({eventId:event.id,text:'My original post',anonymityLevel:'anonymous',allowedHints:{}});
    await memberAccount(api,'reply-member@example.com','izmir','Reply member');await api.joinEvent(event.joinCode);
    await api.openThread({origin:{kind:'post',id:'post-1',eventId:event.id},text:'An incoming reply',anonymityLevel:'anonymous',allowedHints:{},requestId:'incoming'});
    await api.login({email:'deniz@example.com',password:'sekizkarakter'});
  });
  await fireEvent.press(screen.getByTestId('tab-threads'));
  await waitFor(()=>expect(screen.getByTestId('thread-row-thread-1')).toBeTruthy());
  expect(within(screen.getByTestId('tab-threads')).getByText('1')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('thread-row-thread-1'));
  await waitFor(()=>expect(screen.getByText('An incoming reply')).toBeTruthy());
  await waitFor(async()=>expect((await api.getThreads()).unreadCount).toBe(0));
  await fireEvent.press(screen.getByLabelText('Back'));
  await waitFor(()=>expect(screen.getByTestId('tab-threads')).toBeTruthy());
  expect(within(screen.getByTestId('tab-threads')).queryByText('1')).toBeNull();
  } finally {AppState.currentState=appState;}
});

beforeEach(async () => {
  await clearTokens();
  await AsyncStorage.clear();
});

it('saves privacy, muted words, notifications and section changes through Settings',async()=>{
  const api=approvedApi(),session=await signInApproved(api);
  await fireEvent.press(screen.getByTestId('tab-profile'));await fireEvent.press(screen.getByTestId('profile-settings'));
  await waitFor(()=>expect(screen.getByText('Who can write to me')).toBeTruthy());
  expect(screen.queryByTestId('tab-profile')).toBeNull();
  await fireEvent.press(screen.getByText('Who can write to me'));await waitFor(()=>expect(screen.getByRole('radio',{name:'Named only'})).toBeTruthy());
  await fireEvent.press(screen.getByRole('radio',{name:'Named only'}));await waitFor(()=>expect(screen.getByRole('radio',{name:'Named only'}).props.accessibilityState.checked).toBe(true));
  expect((await api.getSettings()).writingPolicy).toBe('named_only');
  await fireEvent.press(screen.getByLabelText('Back'));await fireEvent.press(screen.getByText('Muted words'));
  await waitFor(()=>expect(screen.getByTestId('muted-word')).toBeTruthy());
  await fireEvent.changeText(screen.getByTestId('muted-word'),'IŞIK');await fireEvent.press(screen.getByText('Add'));
  await waitFor(()=>expect(screen.getByText('ışık')).toBeTruthy());
  await fireEvent.press(screen.getByLabelText('Back'));await fireEvent.press(screen.getByText('Notifications'));
  await waitFor(()=>expect(screen.getByRole('switch',{name:'Inbox'})).toBeTruthy());
  await fireEvent.press(screen.getByRole('switch',{name:'Inbox'}));
  await waitFor(()=>expect(screen.getByRole('switch',{name:'Inbox'}).props.accessibilityState.checked).toBe(false));
  await fireEvent.press(screen.getByLabelText('Back'));await fireEvent.press(screen.getByTestId('settings-section-esn-tr'));
  await waitFor(()=>expect(screen.getByTestId('change-section')).toBeTruthy());await fireEvent.press(screen.getByTestId('change-section'));
  await fireEvent.press(screen.getByTestId('section-izmir'));await fireEvent.press(screen.getByTestId('confirm-action'));
  await waitFor(()=>expect(screen.queryByTestId('confirm-sheet')).toBeNull());
  expect(session().me?.status).toBe('active');expect(session().me?.memberships.find(m=>m.organisation.id==='esn-tr')).toMatchObject({section:{id:'izmir',country:'Türkiye'}});
  await waitFor(()=>expect(screen.queryByTestId('change-section')).toBeNull());
});

it('edits the approved profile and requires typed confirmation before real account deletion',async()=>{
  const api=approvedApi(),session=await signInApproved(api);
  await fireEvent.press(screen.getByTestId('tab-profile'));await fireEvent.press(screen.getByTestId('profile-settings'));
  await waitFor(()=>expect(screen.getByText('Edit profile')).toBeTruthy());await fireEvent.press(screen.getByText('Edit profile'));
  await fireEvent.changeText(screen.getByTestId('profile-name'),'Deniz Updated');await fireEvent.press(screen.getByTestId('profile-submit'));
  await waitFor(()=>expect(screen.queryByTestId('profile-setup')).toBeNull());expect(session().me).toMatchObject({name:'Deniz Updated',status:'active'});
  jest.spyOn(api,'deleteAccount').mockRejectedValueOnce(new ApiError('network','offline'));
  await fireEvent.press(screen.getByText('Delete account'));await fireEvent.press(screen.getByTestId('confirm-action'));
  expect(screen.getByTestId('confirm-action').props.accessibilityState.disabled).toBe(true);
  await fireEvent.changeText(screen.getByTestId('delete-word'),'DELETE');
  expect(screen.getByTestId('confirm-action').props.accessibilityState.disabled).toBe(false);
  await fireEvent.press(screen.getByTestId('confirm-action'));
  await waitFor(()=>expect(within(screen.getByTestId('confirm-sheet')).getByRole('alert')).toBeTruthy());
  expect(session().phase).toBe('signedIn');
  await fireEvent.press(screen.getByTestId('confirm-action'));await waitFor(()=>expect(session().phase).toBe('signedOut'));
  await expect(api.login({email:'deniz@example.com',password:'sekizkarakter'})).rejects.toMatchObject({status:401});
});

describe('Events tab', () => {
  it('shows the empty state, the coach mark and working join/create entry points', async () => {
    await signInApproved(approvedApi());

    await waitFor(() =>
      expect(
        screen.getByText('Nothing here yet. Events you join or create show up in this list.'),
      ).toBeTruthy(),
    );
    await waitFor(() => expect(screen.getByTestId('coach-mark')).toBeTruthy());
    expect(screen.getByText('Join an event to get started')).toBeTruthy();

    expect(screen.getByTestId('events-join').props.accessibilityState.disabled).toBe(false);
    expect(screen.getByTestId('events-create').props.accessibilityState.disabled).toBe(false);
  });

  it('creates an event, shows its real QR code, opens its roster and returns to the refreshed list', async () => {
    const api = approvedApi();
    await signInApproved(api);
    await act(async () => { fireEvent.press(screen.getByTestId('events-create')); });
    await act(async () => { fireEvent.changeText(screen.getByTestId('create-name'), 'Welcome night'); });
    await act(async () => { fireEvent.press(screen.getByTestId('create-submit')); });
    await waitFor(() => expect(screen.getByTestId('event-code-screen')).toBeTruthy());
    await waitFor(() => expect(screen.getByLabelText('Event join QR code')).toBeTruthy());
    const events = await api.listMyEvents();
    expect(events).toHaveLength(1);
    expect(events[0].memberCount).toBe(1);
    await act(async () => { fireEvent.press(screen.getByText('Done')); });
    await waitFor(() => expect(screen.getByTestId('event-detail')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('event-show-people')).toBeTruthy());
    // Upcoming board's secondary action opens People.
    await act(async () => { fireEvent.press(screen.getByTestId('event-show-people')); });
    await waitFor(() => expect(screen.getByTestId('event-people-search')).toBeTruthy());
    await act(async () => { fireEvent.changeText(screen.getByTestId('event-people-search'), 'DENİZ'); });
    await waitFor(() => expect(screen.getByTestId('event-person-u1')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByTestId('event-person-u1')); });
    await waitFor(() => expect(screen.getByTestId('event-person-screen')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('Back')); });
    await act(async () => { fireEvent.press(screen.getByLabelText('Back')); });
    await waitFor(() => expect(screen.getByTestId(`event-${events[0].id}`)).toBeTruthy());
  });

  it('keeps the join form usable after an invalid code or network failure', async () => {
    const api = approvedApi();
    await signInApproved(api);
    await act(async () => { fireEvent.press(screen.getByTestId('events-join')); });
    await act(async () => { fireEvent.changeText(screen.getByTestId('join-code'), 'ZZZ-ZZZ'); });
    await act(async () => { fireEvent.press(screen.getByTestId('join-submit')); });
    await waitFor(() => expect(screen.getByText('No event with that code. Check it with whoever shared it.')).toBeTruthy());
    jest.spyOn(api, 'joinEvent').mockRejectedValueOnce(new ApiError('network'));
    await act(async () => { fireEvent.press(screen.getByTestId('join-submit')); });
    await waitFor(() => expect(screen.getByText('Couldn’t load this. Check your connection and try again.')).toBeTruthy());
    expect(screen.getByTestId('join-submit').props.accessibilityState.disabled).toBe(false);
  });

  it('joins another member’s event and opens the joined detail', async () => {
    const api = approvedApi();
    await memberAccount(api,'organizer@example.com','izmir','Organizer');
    const event = await api.createEvent({organisationId:'esn-tr', name: 'İzmir meetup', scope: 'section', cover: 'azure', boardMode: 'approve_first',
      startsAt: new Date(Date.now()+3600000).toISOString(), endsAt: new Date(Date.now()+7200000).toISOString() });
    await api.logout();
    await signInApproved(api);
    await act(async () => { fireEvent.press(screen.getByTestId('events-join')); });
    await act(async () => { fireEvent.changeText(screen.getByTestId('join-code'), event.joinCode); });
    await act(async () => { fireEvent.press(screen.getByTestId('join-submit')); });
    await waitFor(() => expect(screen.getByTestId('join-open')).toBeTruthy());
    expect((await api.getEvent(event.id)).memberCount).toBe(2);
    await act(async () => { fireEvent.press(screen.getByTestId('join-open')); });
    await waitFor(() => expect(screen.getByTestId('event-detail')).toBeTruthy());
  });

  it('hides the coach mark on "Got it" and remembers it', async () => {
    await signInApproved(approvedApi());
    await waitFor(() => expect(screen.getByTestId('coach-mark')).toBeTruthy());

    await act(async () => {
      fireEvent.press(screen.getByText('Got it'));
    });

    expect(screen.queryByTestId('coach-mark')).toBeNull();
    await waitFor(async () => expect(await getPref(PREF_KEYS.coachMarkDismissed)).not.toBeNull());
  });

  it('never shows the coach mark again on a device that dismissed it', async () => {
    await setPref(PREF_KEYS.coachMarkDismissed, '1');
    await signInApproved(approvedApi());

    await waitFor(() => expect(screen.getByTestId('events-empty')).toBeTruthy());
    expect(screen.queryByTestId('coach-mark')).toBeNull();
  });
});

describe('Inbox and Threads tabs', () => {
  it('are empty, and say why', async () => {
    await signInApproved(approvedApi());
    await waitFor(() => expect(screen.getByTestId('events-empty')).toBeTruthy());

    await act(async () => {
      fireEvent.press(screen.getByTestId('tab-inbox'));
    });
    await waitFor(() =>
      expect(screen.getByText('No messages yet. Join an event and see.')).toBeTruthy(),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('tab-threads'));
    });
    await waitFor(() =>
      expect(
        screen.getByText('No threads yet. Reply privately to a post to start one.'),
      ).toBeTruthy(),
    );
  });
});

describe('Profile tab', () => {
  it('is the owner own wall: header, section chip, empty wall and no invented count', async () => {
    await signInApproved(approvedApi());
    await waitFor(() => expect(screen.getByTestId('events-empty')).toBeTruthy());

    await act(async () => {
      fireEvent.press(screen.getByTestId('tab-profile'));
    });

    await waitFor(() => expect(screen.getByTestId('profile-wall-header')).toBeTruthy());
    expect(screen.getByText('MY WALL')).toBeTruthy();
    expect(screen.getByText('DENIZ AKSOY')).toBeTruthy();
    // [D11] section and country on one chip; the country is never its own field.
    expect(screen.getByText('ESN Ankara · Türkiye')).toBeTruthy();
    expect(screen.getByText('Board member at ESN Ankara.')).toBeTruthy();
    expect(
      screen.getByText('Approved messages will show here. Approve one from your inbox.'),
    ).toBeTruthy();

    // The approved count comes from the inbox query.
    expect(screen.getByText(/0 on the wall/)).toBeTruthy();
  });
});

/** Profile tab -> the section chip -> the pushed Section screen. */
async function openSection(api: ApiClient) {
  await signInApproved(api);
  await waitFor(() => expect(screen.getByTestId('events-empty')).toBeTruthy());

  await act(async () => {
    fireEvent.press(screen.getByTestId('tab-profile'));
  });
  await waitFor(() => expect(screen.getByText('ESN Ankara · Türkiye')).toBeTruthy());

  await act(async () => {
    fireEvent.press(screen.getByText('ESN Ankara · Türkiye'));
  });
}

describe('Section screen', () => {
  it('lists the roster with the signed-in member first, the real count and "and N more"', async () => {
    await openSection(approvedApi());

    await waitFor(() => expect(screen.getByTestId('section-roster')).toBeTruthy());
    expect(screen.getByText('SECTION')).toBeTruthy();
    expect(screen.getByText('ESN ANKARA')).toBeTruthy();
    expect(screen.getByText('Türkiye')).toBeTruthy();
    // 212 fixture members plus the viewer, who really did just join it.
    expect(screen.getByText('213 members')).toBeTruthy();
    expect(
      screen.getByText(
        'A section is a tag people put on their profile. It has no admins and no board of its own.',
      ),
    ).toBeTruthy();

    // The viewer heads their own section roster, marked "· you".
    const first = within(screen.getByTestId('section-person-0'));
    expect(first.getByText('Deniz Aksoy · you')).toBeTruthy();
    expect(screen.getByTestId('section-person-1')).toBeTruthy();

    // 213 members, 6 rows sent: the rest are named honestly, not padded out.
    expect(screen.getByText('and 207 more')).toBeTruthy();
  });

  it('omits "and N more" when the roster IS the whole section', async () => {
    class WholeRoster extends MockApi {
      async getSection(id: string): Promise<SectionDetail> {
        const detail = await super.getSection(id);
        const roster = detail.roster.slice(0, 2);
        return { ...detail, memberCount: roster.length, roster, rosterTotal: roster.length };
      }
    }

    await openSection(new WholeRoster({ latencyMs: 0 }));

    await waitFor(() => expect(screen.getByTestId('section-roster')).toBeTruthy());
    expect(screen.getByText('2 members')).toBeTruthy();
    expect(screen.queryByTestId('section-more')).toBeNull();
  });

  it('offers Retry when the roster cannot be loaded, and loads it on the retry', async () => {
    class FlakyApi extends MockApi {
      failNext = true;

      async getSection(id: string): Promise<SectionDetail> {
        if (this.failNext) {
          this.failNext = false;
          throw new ApiError('network', 'offline');
        }
        return super.getSection(id);
      }
    }

    await openSection(new FlakyApi({ latencyMs: 0 }));

    await waitFor(() => expect(screen.getByTestId('section-error')).toBeTruthy());
    expect(
      screen.getByText("Couldn't reach the server. Check your connection and try again."),
    ).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('section-retry'));
    });

    await waitFor(() => expect(screen.getByTestId('section-roster')).toBeTruthy());
    expect(screen.queryByTestId('section-error')).toBeNull();
  });
});


it('keeps the New badge, inbox filters and owner wall synchronized', async () => {
  const api = approvedApi();
  const session = await signInApproved(api);
  const ownerId = session().me!.id;
  await waitFor(() => expect(screen.getByTestId('events-empty')).toBeTruthy());
  await act(async () => {
    const event = await api.createEvent({organisationId:'esn-tr',name:'Message test',scope:'section',cover:'coral',boardMode:'approve_first',
      startsAt:new Date(Date.now()+3600000).toISOString(),endsAt:new Date(Date.now()+7200000).toISOString()});
    await memberAccount(api,'sender@example.com','izmir','Sender'); await api.joinEvent(event.joinCode);
    await api.sendWallMessage({eventId:event.id,recipientId:ownerId,text:'A real test message',anonymityLevel:'anonymous',allowedHints:{}});
    await api.login({email:'deniz@example.com',password:'sekizkarakter'});
  });
  await fireEvent.press(screen.getByTestId('tab-inbox'));
  await waitFor(() => expect(screen.getByTestId('message-message-1')).toBeTruthy());
  expect(within(screen.getByTestId('tab-inbox')).getByText('1')).toBeTruthy();
  const updateMessage = api.updateInboxMessage.bind(api);
  let finishSave!: () => void;
  const saveGate = new Promise<void>(resolve => { finishSave = resolve; });
  const saving = jest.spyOn(api, 'updateInboxMessage').mockImplementation(async (id, state) => {
    await saveGate;
    return updateMessage(id, state);
  });
  await fireEvent.press(within(screen.getByTestId('message-message-1')).getByText('Approve to wall'));
  expect(within(screen.getByTestId('message-message-1')).getByRole('button', {name:'Approve to wall'}).props.accessibilityState).toMatchObject({busy:true, disabled:true});
  expect(within(screen.getByTestId('tab-inbox')).getByText('1')).toBeTruthy();
  await act(async () => { finishSave(); });
  await waitFor(() => expect(screen.queryByTestId('message-message-1')).toBeNull());
  saving.mockRestore();
  expect(within(screen.getByTestId('tab-inbox')).queryByText('1')).toBeNull();
  await fireEvent.press(screen.getByTestId('tab-profile'));
  await waitFor(() => expect(screen.getByText('A real test message')).toBeTruthy());
  expect(screen.getByText(/1 on the wall/)).toBeTruthy();
  const inboxRequest = jest.spyOn(api, 'getInbox').mockRejectedValue(new Error('offline'));
  await fireEvent.press(screen.getByTestId('tab-inbox'));
  await waitFor(() => expect(screen.getByText(t('common.refreshError'))).toBeTruthy());
  await fireEvent.press(screen.getByRole('tab',{name:'On wall'}));
  expect(screen.getByTestId('message-message-1')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('tab-profile'));
  await waitFor(() => expect(screen.getByText(t('common.refreshError'))).toBeTruthy());
  expect(screen.getByText('A real test message')).toBeTruthy();
  inboxRequest.mockRestore();
  await fireEvent.press(screen.getByTestId('tab-inbox'));
  await fireEvent.press(screen.getByRole('tab',{name:'On wall'}));
  await fireEvent.press(within(screen.getByTestId('message-message-1')).getByText('Keep private'));
  await waitFor(() => expect(screen.queryByTestId('message-message-1')).toBeNull());
  await fireEvent.press(screen.getByTestId('tab-profile'));
  await waitFor(() => expect(screen.getByTestId('profile-empty')).toBeTruthy());
  expect(screen.queryByText('A real test message')).toBeNull();
});


async function openLiveBoardWithQueuedPost() {
  const api=approvedApi(); await signInApproved(api);
  await waitFor(()=>expect(screen.getByTestId('events-empty')).toBeTruthy());
  let eventId='';
  await act(async()=>{
    const event=await api.createEvent({organisationId:'esn-tr',name:'Live board test',scope:'section',cover:'coral',boardMode:'approve_first',
      startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString()});eventId=event.id;
    await memberAccount(api,'board-member@example.com','izmir','Board member');await api.joinEvent(event.joinCode);
    await api.sendBoardPost({eventId:event.id,text:'A queued room post',anonymityLevel:'anonymous',allowedHints:{}});
    await api.login({email:'deniz@example.com',password:'sekizkarakter'});
  });
  await fireEvent.press(screen.getByTestId('tab-profile'));
  await fireEvent.press(screen.getByTestId('tab-events'));
  await waitFor(()=>expect(screen.getByTestId('event-'+eventId)).toBeTruthy());
  await fireEvent.press(screen.getByTestId('event-'+eventId));
  await waitFor(()=>expect(screen.getByTestId('board-compose')).toBeTruthy());
  return {api,eventId};
}

it('approves a queued room post and shows only published content in the projector',async()=>{
  await openLiveBoardWithQueuedPost();
  expect(screen.queryByText('A queued room post')).toBeNull();
  await fireEvent.press(screen.getByRole('tab',{name:'Queue'}));
  await waitFor(()=>expect(screen.getByTestId('queue-post-1')).toBeTruthy());
  await fireEvent.press(within(screen.getByTestId('queue-post-1')).getByText('Approve'));
  await waitFor(()=>expect(screen.queryByTestId('queue-post-1')).toBeNull());
  await fireEvent.press(screen.getByRole('tab',{name:'Board'}));
  await waitFor(()=>expect(screen.getByTestId('board-post-1')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('board-projector'));
  await waitFor(()=>expect(screen.getByTestId('projector-stage')).toBeTruthy());
  expect(screen.getByText('A queued room post')).toBeTruthy();
  expect(screen.queryByTestId('board-compose')).toBeNull();
  await fireEvent.press(screen.getByText('Exit projector'));
  await waitFor(()=>expect(screen.getByTestId('board-compose')).toBeTruthy());
});

it('undoes rejection from the toast and closes the board through confirmation',async()=>{
  const {api,eventId}=await openLiveBoardWithQueuedPost();
  await fireEvent.press(screen.getByRole('tab',{name:'Queue'}));
  await waitFor(()=>expect(screen.getByTestId('queue-post-1')).toBeTruthy());
  await fireEvent.press(within(screen.getByTestId('queue-post-1')).getByLabelText('Reject'));
  await waitFor(()=>expect(screen.getByText('Undo')).toBeTruthy());
  await fireEvent.press(screen.getByText('Undo'));
  await waitFor(()=>expect(screen.getByTestId('queue-post-1')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('board-controls'));
  await fireEvent.press(screen.getByTestId('controls-close-board'));
  await fireEvent.press(screen.getByTestId('confirm-action'));
  await waitFor(()=>expect(screen.queryByTestId('confirm-sheet')).toBeNull());
  expect((await api.getBoard(eventId)).event.status).toBe('archived');
  await fireEvent.press(screen.getByRole('tab',{name:'Board'}));
  expect(screen.queryByTestId('board-compose')).toBeNull();
});

it('sends an anonymous moderator room post through the shared composer',async()=>{
  const {api,eventId}=await openLiveBoardWithQueuedPost();
  await fireEvent.press(screen.getByTestId('board-compose'));
  await waitFor(()=>expect(screen.getByTestId('composer-text')).toBeTruthy());
  await fireEvent.changeText(screen.getByTestId('composer-text'),'Welcome from the host');
  await fireEvent.press(screen.getByTestId('composer-send'));
  await waitFor(()=>expect(screen.queryByTestId('composer')).toBeNull());
  await waitFor(()=>expect(screen.getByText('Welcome from the host')).toBeTruthy());
  expect((await api.getBoard(eventId)).posts[0].sender).toEqual({level:'anonymous'});
});


it.each(['en','tr'] as const)('completes moderation, private reply, reveal and block in %s',async locale=>{
  await act(async()=>{await setLocale(locale);});
  try {
    const {api,eventId}=await openLiveBoardWithQueuedPost();
    await fireEvent.press(screen.getByRole('tab',{name:t('queue.title')}));
    await waitFor(()=>expect(screen.getByTestId('queue-post-1')).toBeTruthy());
    await fireEvent.press(within(screen.getByTestId('queue-post-1')).getByText(t('queue.approve')));
    await fireEvent.press(screen.getByRole('tab',{name:t('events.board')}));
    await waitFor(()=>expect(screen.getByTestId('board-post-1-reply')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('board-post-1-reply'));
    await fireEvent.changeText(screen.getByTestId('reply-text'),'Merhaba — hello');
    await fireEvent.press(screen.getByTestId('reply-send'));
    await waitFor(()=>expect(screen.getByTestId('thread-origin')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('thread-more'));await fireEvent.press(screen.getByTestId('more-reveal'));
    expect(screen.getByText(t('threadFlow.revealBody'))).toBeTruthy();await fireEvent.press(screen.getByTestId('confirm-action'));
    await waitFor(()=>expect(screen.queryByTestId('confirm-sheet')).toBeNull());
    await fireEvent.press(screen.getByTestId('thread-more'));await fireEvent.press(screen.getByTestId('more-block'));await fireEvent.press(screen.getByTestId('confirm-action'));
    await waitFor(()=>expect(screen.getByTestId('threads-empty')).toBeTruthy());
    expect((await api.getBoard(eventId)).posts).toHaveLength(1);
  } finally {await act(async()=>{await setLocale('en');});}
});
