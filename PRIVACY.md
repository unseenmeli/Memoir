# Privacy Policy — Memoire

**Last updated: 21 December 2026**

Memoire is a private map diary. You save places you care about, with your own
notes and photos. **Your pins are visible only to you.** There is no sharing,
no feed, no following, and no way for another user of the app to see anything
you save.

Contact: **bnachkebia27@gmail.com** or **unseenmeli@gmail.com**.

## What we collect and why

| What | Why | Where it goes |
|---|---|---|
| Email address and password | To sign you in. Your password is stored only as a salted hash — nobody, including us, can read it back. | Stored by Supabase, our backend provider. **We never email you** — the app sends no mail at all, so there is nothing to unsubscribe from. |
| Display name | Shown on your own profile screen. Defaults to the part of your email before the `@`, and you can change it at any time. | Stored by Supabase. |
| Photos you add to a pin | So your places look like your places. | Stored by **Cloudinary**, a third-party image host, as *authenticated* assets: each one is reachable only through a signed URL that we generate and keep attached to your private pin. Images are resized and re-encoded before upload. |
| Your profile picture | To show on your own profile screen. | Stored by Supabase Storage in a private bucket, readable only by your account. |
| Pin contents — name, description, labels, and the map coordinates you chose | This is the app. | Stored by Supabase, private to your account. |
| The country a pin is in | To count countries on your profile. | When you save a pin, its coordinates are sent to our Supabase geocoding service and, on a cache miss, to Nominatim operated by the OpenStreetMap Foundation. Only the returned two-letter country code is stored on the pin. See their privacy policy. |
| Text you enter in Find | To filter your saved pins. | The search runs on your phone; the text is not sent to the geocoding service. |


## Your device's location

If you allow location access, the app uses your position to sort places by how
far away they are and to show where you are on the map.

**Your device location is never uploaded and never stored.** All distance
calculations happen on your phone. If you decline location access, the app
works normally — it just doesn't show distances.

Note that this is different from the coordinates *of a pin*, which you choose
by pressing a spot on the map. Those are saved, because they are the pin — and
they are the only coordinates that ever leave your phone: once, when you save
the pin, to look up which country it's in (see the table above).

## What we do not do

- We do not sell your data.
- We do not use it for advertising, and we do not track you across other apps
  or websites.
- We do not run analytics or advertising SDKs.
- No other user of the app can see your pins, photos, notes, or location.

## Deleting your account

Settings → **Delete account** permanently erases your pins, their photos (at
Cloudinary), your profile picture, your profile, and your account record itself
— including your email address, which is then free to be used again. This
cannot be undone.

In the rare case that the deletion service is unreachable, the app still
erases all of the above — every pin, photo, your profile picture and your
profile — but the empty account record holding your email address can survive.
Nothing of yours is left in it, but that address stays claimed. Write to either
contact address above and we will remove it.

## Children

Memoire is not directed at children under 13, and we do not knowingly collect
information from them.

## Data retention

Your content is kept until you delete it or delete your account.

Pin photo links do not expire on their own. A signed Cloudinary URL stays valid
for as long as the photo exists, so anyone who obtained one — which requires
access to your account — could keep using it until you delete that photo.
Deleting the photo, the pin, or your account removes the image itself, at which
point the link stops resolving.

## Service providers

- **Supabase** — database, authentication, and profile-picture storage.
- **Cloudinary** — pin photo storage and delivery. See Cloudinary's own privacy
  policy.
- **OpenStreetMap Foundation (Nominatim)** — pin coordinates on a cache miss. Our Supabase service uses a shared cache with hashed request keys and country-code responses. Entries are fresh for seven days; expired entries are removed on a later successful lookup.
- **GitHub (Pages)** — hosts this privacy policy.
- **Apple** — app distribution.

## Changes

If this policy changes materially, we'll update the date at the top and post
the new version at this URL.
