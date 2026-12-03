'use strict';

// Fixed product data. Flavour codes are stored in the database, so never rename a code;
// names and colours can change freely.
// Colours were checked for colour-blind separation (all pairs) on a white surface.
const FLAVOURS = [
  { code: 'MB', name: 'Mango Blaze', colour: '#e3a400', ink: '#3b2a00' },
  { code: 'OS', name: 'Orange Swirl', colour: '#d9480f', ink: '#ffffff' },
  { code: 'GL', name: 'Ginger Lemon', colour: '#1f9d6b', ink: '#ffffff' },
];

const CATEGORIES = [
  {
    code: 'sales', name: 'Sales', colour: '#257de0',
    channels: [
      { code: 'website', name: 'Website (D2C)' },
      { code: 'amazon', name: 'Amazon' },
    ],
  },
  {
    code: 'b2b', name: 'B2B', colour: '#ee7fac',
    channels: [
      { code: 'distributor', name: 'Distributor' },
      { code: 'instamart', name: 'Swiggy Instamart' },
      { code: 'blinkit', name: 'Blinkit' },
      { code: 'horeca', name: 'Cafe / restaurant' },
      { code: 'modern_retail', name: 'Modern retail' },
      { code: 'other_b2b', name: 'Other B2B' },
    ],
  },
  {
    code: 'samples', name: 'Samples (free)', colour: '#6a4ce2',
    channels: [
      { code: 'sample_distributor', name: 'Distributor samples' },
      { code: 'sample_event', name: 'Event / on-ground sampling' },
      { code: 'sample_influencer', name: 'Influencer samples' },
      { code: 'sample_other', name: 'Other samples' },
    ],
  },
  {
    code: 'other', name: 'Other', colour: '#8a8a8a',
    channels: [
      { code: 'transfer', name: 'Stock transfer to another warehouse' },
      { code: 'writeoff', name: 'Damaged / expired / write-off' },
    ],
  },
];

const CHANNELS = {};
for (const cat of CATEGORIES) {
  for (const ch of cat.channels) CHANNELS[ch.code] = { ...ch, category: cat.code };
}

// Channels where a party name is not needed.
const PARTY_OPTIONAL = new Set(['writeoff']);

const PACK_SIZES = [3, 6, 12, 24];

const COURIERS = [
  'Delhivery', 'Blue Dart', 'DTDC', 'Shiprocket', 'Porter',
  'Own vehicle / hand delivery', 'Customer pickup', 'Other',
];

const RETURN_REASONS = [
  'Unsold stock returned',
  'Delivery failed / RTO',
  'Wrong item or quantity sent',
  'Transfer back from another warehouse',
  'Other',
];

// ---------- PR items (merchandise such as UNcubes, tote bags, keychains) ----------
// The items themselves live in the database, so the team can add new ones.

const MERCH_PURPOSE_GROUPS = [
  {
    code: 'pr', name: 'PR & marketing', colour: '#257de0',
    purposes: [
      { code: 'influencer', name: 'Influencer / PR kit' },
      { code: 'event', name: 'Event / on-ground' },
      { code: 'giveaway', name: 'Contest / giveaway' },
      { code: 'corporate', name: 'Corporate gifting' },
    ],
  },
  {
    code: 'trade', name: 'Trade & customers', colour: '#ee7fac',
    purposes: [
      { code: 'partner', name: 'Distributor / retail partner' },
      { code: 'order_freebie', name: 'Freebie with customer orders' },
    ],
  },
  {
    code: 'other', name: 'Internal & other', colour: '#8a8a8a',
    purposes: [
      { code: 'internal', name: 'Team / internal use' },
      { code: 'transfer', name: 'Transfer to another warehouse' },
      { code: 'writeoff', name: 'Damaged / lost / write-off' },
      { code: 'other', name: 'Other' },
    ],
  },
];

const MERCH_PURPOSES = {};
for (const g of MERCH_PURPOSE_GROUPS) {
  for (const p of g.purposes) MERCH_PURPOSES[p.code] = { ...p, group: g.code };
}

// Purposes where a party name is not needed.
const MERCH_PARTY_OPTIONAL = new Set(['internal', 'writeoff', 'order_freebie']);

const MERCH_RETURN_REASONS = [
  'Left over after event',
  'Returned by partner / influencer',
  'Transfer back from another warehouse',
  'Other',
];

const DEFAULT_SETTINGS = {
  largeMerchQty: 200, // ask before saving a PR-item entry bigger than this

  lowStock: { MB: 500, OS: 500, GL: 500 },
  nearExpiryDays: 60,
  largeOutCans: 480, // ask before saving a shipment or return bigger than this
  largeInCans: 20000, // ask before saving a batch bigger than this
  shelfLifeMonths: 0, // 0 = don't pre-fill the expiry date
  staffEditHours: 48, // staff can change their own entries for this long
};

const TIME_ZONE = 'Asia/Kolkata';

module.exports = {
  FLAVOURS, FLAVOUR_CODES: FLAVOURS.map((f) => f.code), CATEGORIES, CHANNELS,
  PARTY_OPTIONAL, PACK_SIZES, COURIERS, RETURN_REASONS, DEFAULT_SETTINGS, TIME_ZONE,
  MERCH_PURPOSE_GROUPS, MERCH_PURPOSES, MERCH_PARTY_OPTIONAL, MERCH_RETURN_REASONS,
};
