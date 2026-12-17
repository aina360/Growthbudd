-- Settings -> Dropdown options -> Family Relationships saved into master_values,
-- which the Families module never read (it reads family_relationship_types). The
-- page now edits the Families list; this carries across what firms had already
-- added, switched off or renamed there. A firm that changed nothing is left
-- alone. The master_values rows stay as they are, unused.

-- Both tables force row-level security and this runs across every firm, so it
-- uses the platform flag the tenant_isolation policy honours (local to this file's
-- transaction).
SELECT set_config('app.is_platform_admin', 'true', true);

-- A firm that changed something and has no list of its own yet gets the shipped one.
INSERT INTO family_relationship_types (tenant_id, key, label, sort_order, is_active, is_system)
SELECT c.tenant_id, d.key, d.label, d.ord, true, true
  FROM (
    SELECT DISTINCT m.tenant_id
      FROM master_values m
      JOIN tenants t ON t.id = m.tenant_id
      LEFT JOIN (VALUES
        ('self', 'Self'), ('spouse', 'Spouse'), ('father', 'Father'), ('mother', 'Mother'), ('son', 'Son'),
        ('daughter', 'Daughter'), ('sibling', 'Sibling'), ('huf', 'HUF Member'), ('other', 'Other')
      ) AS s(key, label) ON s.key = m.key
     WHERE m.master_type = 'relationship'
       AND (NOT m.is_active OR NOT coalesce(m.is_system_default, false) OR m.label <> s.label)
  ) AS c
 CROSS JOIN (VALUES
   ('self', 'Self / Head', 10), ('spouse', 'Spouse', 20), ('son', 'Son', 30), ('daughter', 'Daughter', 40),
   ('father', 'Father', 50), ('mother', 'Mother', 60), ('sibling', 'Sibling', 70), ('huf_karta', 'HUF Karta', 80),
   ('huf_coparcener', 'HUF Co-parcener', 90), ('huf', 'HUF Member', 100), ('other', 'Other', 110)
 ) AS d(key, label, ord)
 WHERE NOT EXISTS (SELECT 1 FROM family_relationship_types f WHERE f.tenant_id = c.tenant_id)
ON CONFLICT (tenant_id, key) DO NOTHING;

-- Relationships the firm added. A name already in its list is not added twice.
INSERT INTO family_relationship_types (tenant_id, key, label, sort_order, is_active, is_system)
SELECT m.tenant_id, m.key, left(btrim(m.label), 60), 500, m.is_active, false
  FROM master_values m
  JOIN tenants t ON t.id = m.tenant_id
 WHERE m.master_type = 'relationship'
   AND NOT coalesce(m.is_system_default, false)
   AND btrim(coalesce(m.label, '')) <> ''
   AND NOT EXISTS (SELECT 1 FROM family_relationship_types f
                    WHERE f.tenant_id = m.tenant_id AND lower(f.label) = lower(btrim(m.label)))
ON CONFLICT (tenant_id, key) DO NOTHING;

-- Shipped ones it switched off. The head of the family's own entry always stays.
UPDATE family_relationship_types f
   SET is_active = false, updated_at = now()
  FROM master_values m
 WHERE m.master_type = 'relationship' AND m.tenant_id = f.tenant_id AND m.key = f.key
   AND NOT m.is_active AND f.key <> 'self';

-- Shipped ones it renamed, unless the name was since changed in Family settings.
UPDATE family_relationship_types f
   SET label = left(btrim(m.label), 60), updated_at = now()
  FROM master_values m,
       (VALUES
         ('self', 'Self', 'Self / Head'), ('spouse', 'Spouse', 'Spouse'), ('father', 'Father', 'Father'),
         ('mother', 'Mother', 'Mother'), ('son', 'Son', 'Son'), ('daughter', 'Daughter', 'Daughter'),
         ('sibling', 'Sibling', 'Sibling'), ('huf', 'HUF Member', 'HUF Member'), ('other', 'Other', 'Other')
       ) AS s(key, seed_label, shipped_label)
 WHERE m.master_type = 'relationship' AND m.tenant_id = f.tenant_id AND m.key = f.key AND s.key = m.key
   AND coalesce(m.is_system_default, false) AND btrim(coalesce(m.label, '')) <> '' AND m.label <> s.seed_label
   AND f.label = s.shipped_label;
