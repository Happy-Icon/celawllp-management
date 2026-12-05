-- ============================================================================
-- Seed Data for C & E Law LLP Advocates (Greenfield Setup)
-- ============================================================================

-- Initial published partner profiles for the public website CMS
INSERT INTO public.cms_attorneys (
  slug, full_name, role_title, short_bio, full_bio,
  specializations, education, admissions, email, phone, photo_path, display_order, is_published
) VALUES
(
  'ezra-nyariki',
  'Ezra Nyariki',
  'Managing Partner',
  'Advocate of the High Court of Kenya specializing in Conveyancing, Land Transactions, and Commercial Litigation.',
  'Ezra Nyariki is a Partner at C & E Law LLP Advocates in Diani Beach, Kenya. He advises individual investors, hospitality enterprises, and corporate clients on coastal real estate conveyancing, land title regularization, dispute resolution, and regulatory compliance.',
  ARRAY['Conveyancing & Real Estate', 'Commercial & Civil Litigation', 'Corporate Advisory'],
  ARRAY['LL.B (Hons) — University of Nairobi', 'Postgraduate Diploma in Law — Kenya School of Law'],
  ARRAY['Advocate of the High Court of Kenya', 'Member, Law Society of Kenya'],
  'ezra@celawllp.com',
  '+254 704 285 692',
  '/images/ezra-nyariki.jpg',
  1,
  true
),
(
  'cynthia-wambua',
  'Cynthia Wambua',
  'Partner',
  'Advocate of the High Court of Kenya focusing on Conveyancing, Family Law, Immigration, and Regulatory Compliance.',
  'Cynthia Wambua is a Partner at C & E Law LLP Advocates. She brings deep experience guiding local and international clients through property acquisitions in Kwale and Mombasa Counties, family & succession matters, work permits and residency applications, and statutory compliance.',
  ARRAY['Conveyancing & Land Law', 'Family & Succession Law', 'Immigration & Work Permits', 'Government Regulatory Compliance'],
  ARRAY['LL.B (Hons)', 'Postgraduate Diploma in Law — Kenya School of Law'],
  ARRAY['Advocate of the High Court of Kenya', 'Member, Law Society of Kenya'],
  'cynthia@celawllp.com',
  '+254 708 512 408',
  '/images/cynthia-wambua.jpg',
  2,
  true
)
ON CONFLICT (slug) DO NOTHING;

-- Starter published legal insight articles
INSERT INTO public.cms_posts (
  slug, title, excerpt, content_md, category, status, published_at
) VALUES
(
  'due-diligence-buying-land-diani-kwale',
  'Essential Due Diligence Steps When Buying Land in Diani & Kwale County',
  'A practical checklist covering official land searches, Land Control Board consent, survey verification, and stamp duty before signing a sale agreement.',
  E'## 1. Conduct an Official Land Search\nAlways verify ownership, acreage, encumbrances, and caveats at the Kwale Land Registry before paying a deposit.\n\n## 2. Verify Physical Boundaries & Survey Maps\nEngage a licensed surveyor to confirm beacons and ensure the ground measurements match the Registry Index Map (RIM).\n\n## 3. Confirm Land Control Board & County Clearances\nObtain Land Control Board consent where applicable, along with rates and land rent clearance certificates.\n\n## 4. Work With an Advocate Through Completion\nYour advocate prepares the Sale Agreement, oversees stakeholder deposits, handles valuation and stamp duty assessment, and registers the transfer in your name.',
  'Legal Updates',
  'published',
  now()
),
(
  'kenya-work-permits-residency-investors',
  'Navigating Kenyan Work Permits & Residency for Foreign Investors',
  'Understanding Class G investor permits, Class D employment permits, and compliance timelines with the Directorate of Immigration Services.',
  E'## Key Permit Classes for Coastal Investors\nForeign nationals investing in hospitality, real estate development, or consultancy along the South Coast commonly apply under **Class G** (specific trade, business, or consultancy) or **Class D** (employment).\n\n## Preparing a Complete Application\nEnsure company registration, KRA PIN, bank proof of capital, and sector clearances are aligned before submission to avoid costly delays.',
  'Legal Updates',
  'published',
  now()
)
ON CONFLICT (slug) DO NOTHING;
