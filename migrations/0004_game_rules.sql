-- The rules a game has been played under (the highest RULES of any build that sent it a turn; see
-- src/savegame.rs). A turn from a build with older rules is refused, so one game never mixes two
-- sets of rules. Games from before this start at 0, which every build may play.
ALTER TABLE games ADD COLUMN rules INTEGER NOT NULL DEFAULT 0;
