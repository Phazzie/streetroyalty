-- Brand kits. Each store keeps its brand kit in kit_json, beside the look it already saves.
-- Add-only. look_json stays and is still written, so old code keeps working during a deploy.
-- Nullable with no default: null means nothing kit-aware has written the row, and readers
-- then use look_json.
alter table stores add column if not exists kit_json text;

-- Start each kit from the store's look. The copy is a pre-kit look with no version, and
-- readKit upgrades it when read. A kit already written is left alone.
update stores set kit_json = look_json where kit_json is null;
