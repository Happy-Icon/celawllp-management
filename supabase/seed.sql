-- ============================================================================
-- Seed Data for C & E Law LLP Advocates (Greenfield Setup)
-- ============================================================================

-- Initial published partner profiles matching the firm's approved website copy
INSERT INTO public.cms_attorneys (
  slug, full_name, role_title, short_bio, full_bio,
  specializations, education, admissions, email, phone, photo_path, display_order, is_published
) VALUES
(
  'ezra-nyariki',
  'Ezra Nyariki',
  'Partner',
  'Ezra Nyariki is a seasoned Advocate of the High Court of Kenya, holding a Bachelor of Laws (LL.B) degree from Moi University (2015) and a Postgraduate Diploma in Law from the Kenya School of Law.',
  E'Ezra Nyariki is a seasoned Advocate of the High Court of Kenya, holding a Bachelor of Laws (LL.B) degree from Moi University (2015) and a Postgraduate Diploma in Law from the Kenya School of Law. He is currently pursuing a Master of Laws (LL.M) degree at Daystar University, further strengthening his academic foundation and commitment to professional development.\n\nEzra began his legal career as an intern at Shem Kebongo & Co. Advocates in September 2014, where he gained foundational experience in legal practice. His dedication, professional competence and legal expertise saw him rise to the position of Associate Advocate in July 2018, a role he held until September 2021.\n\nIn October 2021, Ezra assumed the role of Managing Partner at Musa, Nyariki & Co. Advocates, where he successfully led the firm until December 2024. He subsequently merged his firm with Cynthia Wambua''s C.N Wambua & Co. Advocates to establish C & E Law LLP Advocates, where he currently serves as a Partner.\n\nHis expertise spans a wide range of legal practice areas, including criminal and civil litigation, employment and labour relations, corporate and commercial law, probate and administration, and real estate conveyancing.\n\nHis extensive legal experience, academic advancement and unwavering commitment to delivering practical, strategic and client-focused legal solutions make him a vital pillar of C & E Law LLP Advocates.',
  ARRAY[
    'Criminal & Civil Litigation',
    'Employment & Labour Relations',
    'Corporate & Commercial Law',
    'Probate & Administration',
    'Real Estate & Conveyancing'
  ],
  ARRAY[
    'Bachelor of Laws (LL.B) — Moi University (2015)',
    'Postgraduate Diploma in Law — Kenya School of Law',
    'Master of Laws (LL.M) — Daystar University (Ongoing)'
  ],
  ARRAY['Advocate of the High Court of Kenya'],
  'nyariki@celawllp.com',
  '+254 704 285 692',
  NULL,
  1,
  true
),
(
  'cynthia-wambua',
  'Cynthia Wambua',
  'Partner',
  'Cynthia Wambua is an Advocate of the High Court of Kenya and a Partner at C & E Law LLP Advocates.',
  E'Cynthia Wambua is an Advocate of the High Court of Kenya and a Partner at C & E Law LLP Advocates. She holds a Bachelor of Laws (LL.B) degree from Moi University, obtained in 2019, and a Postgraduate Diploma in Law from the Kenya School of Law.\n\nCynthia began her legal career as an intern at Matata & Company Advocates before undertaking her pupillage at Mwende Waweru & Company Associates, where she developed practical experience across various areas of legal practice. She subsequently joined Obonyo Legal Advocates in February 2022, serving the firm until April 2024.\n\nIn May 2025, Cynthia established C.N Wambua & Co. Advocates, focusing on client-centred legal solutions. She later merged her practice with Ezra Nyariki’s Musa, Nyariki & Co. Advocates to establish C & E Law LLP Advocates, where she currently serves as a Partner.\n\nHer practice encompasses real estate conveyancing, corporate and commercial law, and family law, including probate and administration, divorce, and children’s law. Cynthia is committed to providing practical, professional and client-focused legal services tailored to her clients’ needs.',
  ARRAY[
    'Real Estate & Conveyancing',
    'Corporate & Commercial Law',
    'Family Law',
    'Probate & Administration',
    'Divorce',
    'Children’s Law'
  ],
  ARRAY[
    'Bachelor of Laws (LL.B) — Moi University (2019)',
    'Postgraduate Diploma in Law — Kenya School of Law'
  ],
  ARRAY['Advocate of the High Court of Kenya'],
  'wambua@celawllp.com',
  '+254 708 512 408',
  NULL,
  2,
  true
)
ON CONFLICT (slug) DO UPDATE SET
  full_name = EXCLUDED.full_name,
  role_title = EXCLUDED.role_title,
  short_bio = EXCLUDED.short_bio,
  full_bio = EXCLUDED.full_bio,
  specializations = EXCLUDED.specializations,
  education = EXCLUDED.education,
  admissions = EXCLUDED.admissions,
  email = EXCLUDED.email,
  phone = EXCLUDED.phone,
  photo_path = EXCLUDED.photo_path,
  display_order = EXCLUDED.display_order,
  is_published = EXCLUDED.is_published;

-- Blog articles are authored and published by firm staff via the Website CMS.
