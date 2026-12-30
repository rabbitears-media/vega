/**
 * Whether profile view `view` holds item `item` for account `account`, each
 * SQL. Correlated, so it seeks the one item: `item IN (SELECT item_id FROM
 * view …)` builds the view over every item of every library first.
 */
export const inView = (view: 'profile_item' | 'profile_item_open', account: string, item: string) =>
  `EXISTS (SELECT 1 FROM ${view} pv WHERE pv.account_id = ${account} AND pv.item_id = ${item})`;
