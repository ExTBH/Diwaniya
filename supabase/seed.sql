-- Local dev seed. Creates the closed group of ~10 members so every screen has data
-- and the email-OTP login flow is testable locally (Mailpit catches the codes).
--
-- Auth is invite-only (enable_signup=false). These users are inserted directly into
-- auth.users here (the local equivalent of القايد inviting them). The handle_new_user
-- trigger creates the matching public.profiles row; we then set domain flags.
--
-- Admin (القايد) is the JWT app_metadata.is_admin claim — set in raw_app_meta_data.
-- Passwords are unused (login is OTP) but set so the rows are well-formed.

set search_path = '';

do $$
declare
  m record;
  uid uuid;
  members jsonb := '[
    {"email":"admin@diwaniya.test",  "name":"ناصر القايد",   "admin":true,  "employed":true},
    {"email":"ali@diwaniya.test",    "name":"علي المنصور",    "admin":false, "employed":true},
    {"email":"yousif@diwaniya.test", "name":"يوسف الدوسري",   "admin":false, "employed":true},
    {"email":"hamad@diwaniya.test",  "name":"حمد الكوهجي",    "admin":false, "employed":true},
    {"email":"sayed@diwaniya.test",  "name":"سيد محمود",      "admin":false, "employed":true},
    {"email":"jasim@diwaniya.test",  "name":"جاسم العريّض",   "admin":false, "employed":true},
    {"email":"fadhel@diwaniya.test", "name":"فاضل البحراني",  "admin":false, "employed":false},
    {"email":"mahmood@diwaniya.test","name":"محمود سلمان",    "admin":false, "employed":true},
    {"email":"khalid@diwaniya.test", "name":"خالد العالي",    "admin":false, "employed":false},
    {"email":"redha@diwaniya.test",  "name":"رضا الستري",     "admin":false, "employed":true}
  ]'::jsonb;
begin
  for m in select * from jsonb_array_elements(members) as e(v)
  loop
    uid := gen_random_uuid();

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at,
      -- GoTrue scans these token columns into Go strings; NULL crashes it (500 on /otp).
      confirmation_token, recovery_token, email_change_token_new, email_change,
      email_change_token_current, phone_change, phone_change_token, reauthentication_token
    )
    values (
      '00000000-0000-0000-0000-000000000000',
      uid,
      'authenticated',
      'authenticated',
      m.v ->> 'email',
      extensions.crypt('diwaniya-dev', extensions.gen_salt('bf')),
      now(),
      jsonb_build_object(
        'provider', 'email',
        'providers', jsonb_build_array('email'),
        'is_admin', (m.v ->> 'admin')::boolean
      ),
      jsonb_build_object('display_name', m.v ->> 'name'),
      now(),
      now(),
      '', '', '', '', '', '', '', ''
    );

    insert into auth.identities (
      provider_id, user_id, identity_data, provider, last_sign_in_at,
      created_at, updated_at
    )
    values (
      m.v ->> 'email',
      uid,
      jsonb_build_object('sub', uid::text, 'email', m.v ->> 'email', 'email_verified', true),
      'email',
      now(),
      now(),
      now()
    );

    -- handle_new_user created the profile; set domain flags.
    update public.profiles
      set is_employed = (m.v ->> 'employed')::boolean
      where id = uid;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Fund / Payments seed (P5) — current month 2026-06.
-- base_split 60 × 10 members + a hand-composed دوران الكبار of 3 × 30 = target
-- 690 BHD. The الكبار half lives in public.major_rotation (per member, per
-- month) — there is no configured default count or cut any more.
-- ---------------------------------------------------------------------------

insert into public.diwaniya (
  name, base_split, member_target,
  vote_majority, approval_threshold,
  benefit_collector_name, benefit_iban, benefit_phone,
  location_name, location_address, location_lat, location_lng
) values (
  'الديوانية', 60, 10,
  0.5, 4,
  'ناصر القايد', 'BH29BMAG00001299123456', '+97336000000',
  'ديوانية الفريج', 'سند، مملكة البحرين', 26.1486, 50.5860
);

insert into public.fund_months (month, target, status)
values ('2026-06-01', 690, 'open');

-- Per-member payments for the month. Mix of paid / claimed / unpaid so the
-- status board, the admin confirm flow, and the member self-claim flow are all
-- demonstrable. Inserted directly (the BEFORE UPDATE enforce trigger only fires
-- on UPDATE), so we set confirmation columns explicitly here.
insert into public.payments (
  month, member_id, base_amount, major_extra, status, claimed_at, confirmed_by, confirmed_at
)
select
  '2026-06-01'::date,
  p.id,
  60,
  v.major_extra,
  v.status,
  case when v.status in ('claimed', 'paid') then now() else null end,
  case when v.status = 'paid'
       then (select id from auth.users where email = 'admin@diwaniya.test')
       else null end,
  case when v.status = 'paid' then now() else null end
from (values
  ('admin@diwaniya.test',   0, 'paid'),
  ('ali@diwaniya.test',    30, 'paid'),
  ('yousif@diwaniya.test', 30, 'claimed'),
  ('hamad@diwaniya.test',   0, 'paid'),
  ('sayed@diwaniya.test',  30, 'unpaid'),
  ('jasim@diwaniya.test',   0, 'claimed'),
  ('fadhel@diwaniya.test',  0, 'unpaid'),
  ('mahmood@diwaniya.test', 0, 'paid'),
  ('khalid@diwaniya.test',  0, 'unpaid'),
  ('redha@diwaniya.test',   0, 'unpaid')
) as v(email, major_extra, status)
join auth.users u on u.email = v.email
join public.profiles p on p.id = u.id;

-- The major-split draw (دوران الكبار) for the month: 3 employed members.
insert into public.major_rotation (month, member_id, extra_amount)
select '2026-06-01'::date, p.id, 30
from auth.users u
join public.profiles p on p.id = u.id
where u.email in ('ali@diwaniya.test', 'yousif@diwaniya.test', 'sayed@diwaniya.test');

-- ---------------------------------------------------------------------------
-- Spending / Requests seed (P6). created_by/payer/proposer must be set
-- explicitly here — their auth.uid() defaults are null under the seeding role.
-- ---------------------------------------------------------------------------

-- Actual spending across the last 6 months (for the budget chart + lists).
insert into public.spending (title, amount, category, payer_id, spent_on, created_by)
select v.title, v.amount, v.category, p.id, v.spent_on::date, p.id
from (values
  ('عشاء مشاوي',         45.500, 'food',   'ali@diwaniya.test',    '2026-01-12'),
  ('كرك وشاي',            8.250, 'coffee', 'hamad@diwaniya.test',  '2026-01-25'),
  ('لعبة بلايستيشن',     22.000, 'games',  'yousif@diwaniya.test', '2026-02-08'),
  ('عشاء برجر',          31.750, 'food',   'jasim@diwaniya.test',  '2026-02-20'),
  ('اشتراك أفلام',        5.500, 'movies', 'ali@diwaniya.test',    '2026-03-03'),
  ('قهوة الصبح',          6.750, 'coffee', 'mahmood@diwaniya.test','2026-03-18'),
  ('غدا سمك',            58.000, 'food',   'redha@diwaniya.test',  '2026-04-05'),
  ('ورق لعب ودومينو',    12.500, 'games',  'sayed@diwaniya.test',  '2026-04-22'),
  ('عشاء الفريج',        67.250, 'food',   'ali@diwaniya.test',    '2026-05-10'),
  ('كرك الديوانية',       9.000, 'coffee', 'hamad@diwaniya.test',  '2026-05-28'),
  ('مشاوي نص الشهر',     52.500, 'food',   'yousif@diwaniya.test', '2026-06-06'),
  ('حلويات وضيافة',      18.750, 'other',  'jasim@diwaniya.test',  '2026-06-14')
) as v(title, amount, category, payer_email, spent_on)
join auth.users u on u.email = v.payer_email
join public.profiles p on p.id = u.id;

-- A couple of open requests (below the approval threshold) + one that will be
-- auto-promoted to planned_spending by the promotion trigger when its 4th
-- approval lands below.
insert into public.requests (title, reason, est_cost, proposer_id)
select v.title, v.reason, v.est_cost, p.id
from (values
  ('بلايستيشن ٥ للديوانية', 'نلعب سوا بالليالي', 200.000, 'ali@diwaniya.test'),
  ('شاشة كبيرة للمجلس',     'نتابع المباريات',   150.000, 'sayed@diwaniya.test')
) as v(title, reason, est_cost, proposer_email)
join auth.users u on u.email = v.proposer_email
join public.profiles p on p.id = u.id;

-- 2 approvals on the PS5 request (stays open: threshold is 4).
insert into public.request_approvals (request_id, member_id)
select r.id, p.id
from public.requests r
cross join (values ('yousif@diwaniya.test'), ('hamad@diwaniya.test')) as v(email)
join auth.users u on u.email = v.email
join public.profiles p on p.id = u.id
where r.title = 'بلايستيشن ٥ للديوانية';

-- 4 approvals on the screen request → crosses threshold → promotion trigger
-- flips it to 'approved' and creates a planned_spending row.
insert into public.request_approvals (request_id, member_id)
select r.id, p.id
from public.requests r
cross join (values
  ('yousif@diwaniya.test'), ('hamad@diwaniya.test'),
  ('jasim@diwaniya.test'), ('mahmood@diwaniya.test')
) as v(email)
join auth.users u on u.email = v.email
join public.profiles p on p.id = u.id
where r.title = 'شاشة كبيرة للمجلس';

-- ---------------------------------------------------------------------------
-- Votes / Events / Instant Vote / Food directory seed (P7).
-- created_by/member_id are set explicitly (auth.uid() is null under seeding).
-- ---------------------------------------------------------------------------

-- Food directory (القايد-curated).
insert into public.food_places (name, category, area, phone, whatsapp, maps_url, note) values
  ('مشاوي الفريج',  'مشاوي', 'سند',     '17000001', '97336000001', 'https://maps.google.com/?q=mashawi', 'لحم ودجاج طازة'),
  ('كرك الصبح',      'كرك',   'العدلية', '17000002', '97336000002', 'https://maps.google.com/?q=karak',   'أحسن كرك بالمنطقة'),
  ('برجر هاوس',      'برجر',  'الجفير',  '17000003', '97336000003', 'https://maps.google.com/?q=burger',  'وجبات عائلية'),
  ('مندي وزني',      'مندي',  'المنامة', '17000004', '97336000004', 'https://maps.google.com/?q=mandi',   'يكفي ٥ أشخاص'),
  ('بيتزا الحارة',   'بيتزا', 'الرفاع',  '17000005', '97336000005', 'https://maps.google.com/?q=pizza',   'توصيل سريع');

do $$
declare
  ali uuid;     yousif uuid;  hamad uuid;  sayed uuid;  jasim uuid;  mahmood uuid;
  vote_opts uuid; vote_yn uuid;
  opt_bar uuid; opt_chalet uuid; opt_majlis uuid;
  ev uuid; iv uuid;
  place_mashawi uuid; place_burger uuid; place_mandi uuid;
begin
  select id into ali     from auth.users where email = 'ali@diwaniya.test';
  select id into yousif  from auth.users where email = 'yousif@diwaniya.test';
  select id into hamad   from auth.users where email = 'hamad@diwaniya.test';
  select id into sayed   from auth.users where email = 'sayed@diwaniya.test';
  select id into jasim   from auth.users where email = 'jasim@diwaniya.test';
  select id into mahmood from auth.users where email = 'mahmood@diwaniya.test';

  select id into place_mashawi from public.food_places where name = 'مشاوي الفريج';
  select id into place_burger  from public.food_places where name = 'برجر هاوس';
  select id into place_mandi   from public.food_places where name = 'مندي وزني';

  -- Options vote: where to go this weekend.
  insert into public.votes (title, type, deadline, created_by)
    values ('وين نطلع الويكند؟', 'options', now() + interval '2 days', ali)
    returning id into vote_opts;
  insert into public.vote_options (vote_id, label, icon) values
    (vote_opts, 'البر',     'tent')    returning id into opt_bar;
  insert into public.vote_options (vote_id, label, icon) values
    (vote_opts, 'الشاليه', 'waves')   returning id into opt_chalet;
  insert into public.vote_options (vote_id, label, icon) values
    (vote_opts, 'المجلس',  'home')    returning id into opt_majlis;
  insert into public.vote_ballots (vote_id, member_id, option_id) values
    (vote_opts, ali, opt_bar),
    (vote_opts, yousif, opt_bar),
    (vote_opts, hamad, opt_chalet),
    (vote_opts, sayed, opt_bar),
    (vote_opts, jasim, opt_majlis);

  -- Yes/No vote.
  insert into public.votes (title, type, deadline, created_by)
    values ('نسوي رحلة العيد؟', 'yes_no', now() + interval '3 days', sayed)
    returning id into vote_yn;
  insert into public.vote_ballots (vote_id, member_id, choice) values
    (vote_yn, sayed, true),
    (vote_yn, ali, true),
    (vote_yn, hamad, false);

  -- Upcoming event with RSVPs.
  insert into public.events (title, starts_at, place_from_diwaniya, note, created_by)
    values ('قعدة الخميس', '2026-06-25 21:00:00+03', true, 'عشاء ولعب', mahmood)
    returning id into ev;
  insert into public.event_rsvps (event_id, member_id, status) values
    (ev, mahmood, 'going'),
    (ev, ali, 'going'),
    (ev, yousif, 'going'),
    (ev, hamad, 'declined');

  -- Instant vote (poll) over food places.
  insert into public.instant_votes (title, mode, closes_at, created_by)
    values ('منين ناكل الليلة؟', 'poll', now() + interval '6 hours', hamad)
    returning id into iv;
  insert into public.instant_vote_ballots (instant_vote_id, member_id, place_id) values
    (iv, hamad, place_mashawi),
    (iv, ali, place_mashawi),
    (iv, yousif, place_burger),
    (iv, jasim, place_mandi);

  -- Notifications for ali (P8) — a mix of unread/read across types, newest first.
  insert into public.notifications (member_id, type, title, body, url, read, created_at) values
    (ali, 'payment_due',     'قسط الشهر',        'باقي عليك قسط يونيو 👀', '/payments',     false, now() - interval '2 hours'),
    (ali, 'vote_closing',    'تصويت قرب يخلص',   'صوّت بـ«وين نطلع الويكند؟» قبل لا يقفل', '/votes', false, now() - interval '5 hours'),
    (ali, 'event_tomorrow',  'مناسبة باچر',      'قعدة الخميس الساعة ٩ بالديوانية 🎉', '/events', false, now() - interval '1 day'),
    (ali, 'request_approved','طلبك انوافق ✓',    'صار «شاشة كبيرة للمجلس» مخطط شراء',  '/requests', true,  now() - interval '2 days'),
    (ali, 'rotation_drawn',  'انسحبوا الكبار',   'إنت من الكبار هالشهر 💪',            '/payments', true,  now() - interval '3 days');
end $$;

-- ---------------------------------------------------------------------------
-- Chores seed (المهام). created_by set explicitly (auth.uid() is null under
-- seeding). Occurrences are inserted directly here to simulate that the daily
-- generator already ran: the rotation chore has TODAY's pending turn (ali,
-- pool[0]) with the pointer already advanced to 1, plus YESTERDAY's completed
-- turn (sayed, pool[3] — the pointer wrapped 3→0 yesterday, 0→1 today). So a
-- manual generate_chore_occurrences() run today is a no-op (idempotent skip).
-- ---------------------------------------------------------------------------

do $$
declare
  admin_id uuid; ali uuid; yousif uuid; hamad uuid; sayed uuid; jasim uuid; mahmood uuid;
  chore_majlis uuid; chore_coffee uuid;
  today date := (now() at time zone 'Asia/Bahrain')::date;
begin
  select id into admin_id from auth.users where email = 'admin@diwaniya.test';
  select id into ali      from auth.users where email = 'ali@diwaniya.test';
  select id into yousif   from auth.users where email = 'yousif@diwaniya.test';
  select id into hamad    from auth.users where email = 'hamad@diwaniya.test';
  select id into sayed    from auth.users where email = 'sayed@diwaniya.test';
  select id into jasim    from auth.users where email = 'jasim@diwaniya.test';
  select id into mahmood  from auth.users where email = 'mahmood@diwaniya.test';

  -- Rotation chore: daily majlis tidy-up, 4-member shuffled pool, one per day.
  insert into public.chores (title, description, frequency, assignment_mode, assignees_per_occurrence, rotation_pointer, created_by)
    values ('ترتيب المجلس', 'رتّب المجلس ونظّفه قبل القعدة', 'daily', 'rotation', 1, 1, admin_id)
    returning id into chore_majlis;
  insert into public.chore_members (chore_id, member_id, rotation_order) values
    (chore_majlis, ali,    0),
    (chore_majlis, yousif, 1),
    (chore_majlis, hamad,  2),
    (chore_majlis, sayed,  3);

  -- Fixed chore: Thursday coffee & tea duty, same two members every week.
  insert into public.chores (title, description, frequency, weekday, assignment_mode, created_by)
    values ('قهوة وشاي الخميس', 'جهّزوا القهوة والشاي لقعدة الخميس', 'weekly', 4, 'fixed', admin_id)
    returning id into chore_coffee;
  insert into public.chore_members (chore_id, member_id, rotation_order) values
    (chore_coffee, jasim,   0),
    (chore_coffee, mahmood, 1);

  -- Occurrences: yesterday's turn done (sayed), today's turn pending (ali).
  insert into public.chore_occurrences (chore_id, member_id, due_date, status, done_at) values
    (chore_majlis, sayed, today - 1, 'done', now() - interval '1 day'),
    (chore_majlis, ali,   today,     'pending', null);

  -- The notification the generator would have sent for today's turn.
  insert into public.notifications (member_id, type, title, body, url, read, created_at) values
    (ali, 'chore_assigned', 'دورك اليوم', 'عليك «ترتيب المجلس» اليوم — لا تنساها', '/chores', false, now() - interval '30 minutes');
end $$;
