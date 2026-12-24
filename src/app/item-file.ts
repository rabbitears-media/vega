/** Each item's files, those of its editions, as rows of item_id, edition_id and media_file_id, for a FROM clause. */
export const ITEM_FILE =
  '(SELECT e.item_id, ef.edition_id, ef.media_file_id FROM edition e JOIN edition_file ef ON ef.edition_id = e.id)';
