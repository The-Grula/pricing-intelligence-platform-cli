import type { OperationId } from './spec.ts';

export type Effect = 'read' | 'change' | 'live-change';

export type Feature = 'price-releases' | 'price-tests' | 'price-files' | 'customer-deals' | 'leakage-checks' | 'sales-checks' | 'rebates' | 'impact-simulations';

export interface CommandDefinition {
  name: string;
  operation: OperationId;
  effect: Effect;
  summary: string;
  feature?: Feature;
  fetchesReleaseVersion?: true;
  returnsSecret?: true;
  countsPagesFromZero?: true;
  example?: string;
}

function read(name: string, operation: OperationId, summary: string, more: Partial<CommandDefinition> = {}): CommandDefinition {
  return { name, operation, effect: 'read', summary, ...more };
}

function change(name: string, operation: OperationId, summary: string, more: Partial<CommandDefinition> = {}): CommandDefinition {
  return { name, operation, effect: 'change', summary, ...more };
}

function liveChange(name: string, operation: OperationId, summary: string, more: Partial<CommandDefinition> = {}): CommandDefinition {
  return { name, operation, effect: 'live-change', summary, ...more };
}

const releases = { feature: 'price-releases' } as const;
const releaseDraft = { ...releases, fetchesReleaseVersion: true } as const;
const priceTests = { feature: 'price-tests' } as const;
const priceFiles = { feature: 'price-files' } as const;
const deals = { feature: 'customer-deals' } as const;
const salesChecks = { feature: 'sales-checks' } as const;
const rebates = { feature: 'rebates' } as const;
const simulations = { feature: 'impact-simulations' } as const;

export const commands: CommandDefinition[] = [
  read('prices get', 'GetPriceByPriceDrivers', 'Look up one price. An amount of null means no price was found.', {
    example: '--driver Product=ABC --driver Client="ACME GmbH" --currency EUR --date 2026-12-31',
  }),
  read('prices get-many', 'GetPricesByPriceDrivers', 'Look up at most 100 prices in one request.', { example: '--file lookups.json' }),
  read('prices submit-job', 'SubmitPriceLookupBatchJob', 'Start a background job that looks up at most 100 prices.', { example: '--file lookups.json' }),
  read('prices get-job', 'GetPriceLookupBatchJob', 'Get the status of a price lookup job, and its prices once it has finished.'),
  read('pricing-version get', 'GetPricingVersion', "Get the Environment's Pricing Version, which goes up whenever its prices may have changed."),

  read('price-lists list', 'GetPricingPolicies', 'List Price Lists.', { example: '--search ABC --all' }),
  read('price-lists get', 'GetPricingPolicy', 'Get a Price List with its prices and version.'),
  liveChange('price-lists create', 'CreatePricingPolicy', 'Create a Price List.', { example: '--file price-list.json --yes' }),
  liveChange('price-lists update', 'UpdatePricingPolicy', 'Replace the driver values and prices of a Price List.'),
  liveChange('price-lists delete', 'SoftDeletePricingPolicy', 'Delete a Price List.'),
  read('price-lists preview-mass-update', 'PreviewMassUpdatePricingPolicies', 'Show what changing many Price Lists by a percentage or amount would do.'),
  liveChange('price-lists mass-update', 'MassUpdatePricingPolicies', 'Change many Price Lists by a percentage or amount.'),

  read('price-list-drivers list', 'GetPricingPolicyDrivers', 'List the drivers that Price Lists can use.'),
  read('price-list-drivers get', 'GetPricingPolicyDriver', 'Get a driver that Price Lists can use.'),
  liveChange('price-list-drivers create', 'CreatePricingPolicyDriver', 'Let Price Lists use a driver.'),
  liveChange('price-list-drivers update', 'UpdatePricingPolicyDriver', 'Change a driver that Price Lists can use.'),

  read('price-adjustments list', 'GetPriceAdjustmentPolicies', 'List the Price Adjustments (discounts and fees) in a category.', { example: '--category-id <id> --all' }),
  read('price-adjustments get', 'GetPriceAdjustmentPolicy', 'Get a Price Adjustment with its version.'),
  liveChange('price-adjustments create', 'CreatePriceAdjustmentPolicy', 'Create a Price Adjustment.'),
  liveChange('price-adjustments update', 'UpdatePriceAdjustmentPolicy', 'Replace a Price Adjustment.'),
  liveChange('price-adjustments delete', 'SoftDeletePriceAdjustmentPolicy', 'Delete a Price Adjustment.'),
  liveChange('price-adjustments reorder', 'ReorderPriceAdjustmentPolicies', 'Change the order of the Price Adjustments in a category.'),

  read('price-adjustment-categories list', 'GetPriceAdjustmentPolicyCategories', 'List the categories that group Price Adjustments.'),
  read('price-adjustment-categories get', 'GetPriceAdjustmentPolicyCategory', 'Get a category of Price Adjustments.'),
  liveChange('price-adjustment-categories create', 'CreatePriceAdjustmentPolicyCategory', 'Create a category of Price Adjustments.'),
  liveChange('price-adjustment-categories update', 'UpdatePriceAdjustmentPolicyCategory', 'Change a category of Price Adjustments.'),

  read('price-adjustment-category-drivers list', 'GetPriceAdjustmentCategoryDrivers', 'List the drivers that the Price Adjustments in a category can use.'),
  read('price-adjustment-category-drivers get', 'GetPriceAdjustmentCategoryDriver', 'Get a driver that the Price Adjustments in a category can use.'),
  liveChange('price-adjustment-category-drivers create', 'CreatePriceAdjustmentCategoryDriver', 'Let the Price Adjustments in a category use a driver.'),
  liveChange('price-adjustment-category-drivers update', 'UpdatePriceAdjustmentCategoryDriver', 'Change a driver that the Price Adjustments in a category can use.'),

  read('drivers list', 'GetDrivers', 'List drivers, such as Product or Client.', { example: '--all' }),
  read('drivers get', 'GetDriver', 'Get a driver.'),
  liveChange('drivers create', 'CreateDriver', 'Create a driver.', { example: '--name Region --yes' }),
  liveChange('drivers update', 'UpdateDriver', 'Rename a driver.'),

  read('driver-items list', 'GetDriverItems', 'List the values of a driver.', { example: '<driver-id> --search ABC' }),
  read('driver-items get', 'GetDriverItem', 'Get a driver value.'),
  liveChange('driver-items create', 'CreateDriverItem', 'Create a driver value.'),
  liveChange('driver-items create-many', 'CreateDriverItems', 'Create several driver values.'),
  liveChange('driver-items update', 'UpdateDriverItem', 'Change a driver value.'),
  liveChange('driver-items delete', 'DeleteDriverItem', 'Delete a driver value.'),

  read('guardrails list', 'GetEnvironmentPriceGuardrails', 'List the guardrails that keep calculated prices within limits.'),
  read('guardrails get', 'GetEnvironmentPriceGuardrail', 'Get a guardrail.'),
  read('guardrails margin-floors', 'GetMarginFloors', 'Get the Margin Floors, and whether they are switched on.'),
  liveChange('guardrails create', 'CreateEnvironmentPriceGuardrail', 'Create a guardrail for a currency.'),
  liveChange('guardrails update', 'UpdateEnvironmentPriceGuardrail', 'Replace a guardrail.'),
  liveChange('guardrails delete', 'DeleteEnvironmentPriceGuardrail', 'Delete a guardrail.'),

  read('customer-deals availability', 'GetCustomerDealAvailability', 'Say whether Customer Deals are switched on.'),
  read('customer-deals list', 'GetCustomerDeals', 'List Customer Deals.', { ...deals, example: '--search "ACME"' }),
  read('customer-deals get', 'GetCustomerDeal', 'Get a Customer Deal.', deals),
  liveChange('customer-deals create', 'CreateCustomerDeal', 'Create a Customer Deal. It applies to price lookups as soon as it is saved.', deals),
  liveChange('customer-deals update', 'UpdateCustomerDeal', 'Replace a Customer Deal.', deals),
  liveChange('customer-deals delete', 'DeleteCustomerDeal', 'Delete a Customer Deal.', deals),

  read('price-files availability', 'GetPriceFileAvailability', 'Say whether importing and exporting Price Files is switched on.'),
  read('price-files export', 'ExportPriceFile', 'Export the prices that hold on a day as a Price File (CSV).', { ...priceFiles, example: '--valid-on 2026-12-31 --save-to prices.csv' }),
  read('price-files preview', 'PreviewPriceFile', 'Show what importing a Price File would change, its problems, and the Pricing Version the import needs.', {
    ...priceFiles,
    example: '--csv-file prices.csv --effective-from 2027-01-01',
  }),
  liveChange('price-files import', 'ImportPriceFile', 'Import a Price File: all of it or nothing.', {
    ...priceFiles,
    example: '--csv-file prices.csv --effective-from 2027-01-01 --pricing-version 42 --yes',
  }),

  read('price-releases availability', 'GetPriceReleaseAvailability', 'Say whether Price Releases are switched on.'),
  read('price-releases list', 'GetPriceReleases', 'List Price Releases, newest first.', { ...releases, example: '--status InReview --status Approved' }),
  read('price-releases get', 'GetPriceRelease', 'Get a Price Release with its changes, problems, history and version.', releases),
  change('price-releases create', 'CreatePriceRelease', 'Create a draft Price Release.', { ...releases, example: '--name "January prices" --effective-date 2027-01-01' }),
  change('price-releases edit', 'EditPriceRelease', 'Change the name and Effective Date. The Price Release becomes a draft again.', releaseDraft),
  change('price-releases delete', 'DeletePriceRelease', 'Delete an unpublished Price Release.', releaseDraft),
  read('price-releases get-price-list', 'GetPriceListTermsInRelease', "Get a Price List's prices on the Effective Date, with the changes in the Price Release.", releases),
  read('price-releases get-price-adjustment', 'GetDiscountTermsInRelease', "Get a Price Adjustment's terms on the Effective Date, with the changes in the Price Release.", releases),
  change('price-releases save-price-list', 'SavePriceListInRelease', 'Add a new Price List, or new prices for an existing one, to a draft. Live prices do not change.', releases),
  change('price-releases save-price-adjustment', 'SaveDiscountInRelease', 'Add a new Price Adjustment, or new terms for an existing one, to a draft. Live prices do not change.', releases),
  change('price-releases end', 'EndInRelease', 'Plan the end of a Price List or Price Adjustment in a draft. Live prices do not change.', releases),
  change('price-releases mass-update', 'MassUpdateInRelease', 'Change many Price Lists by a percentage or amount in a draft. Live prices do not change.', {
    ...releases,
    example: '<id> --price-list-id <price-list-id> --adjustment-type Percentage --adjustment-value 3.5',
  }),
  read('price-releases preview-import', 'PreviewImportIntoRelease', 'Show what importing a Price File into a draft would change.', releases),
  change('price-releases import', 'ImportIntoRelease', 'Import a Price File into a draft. Live prices do not change.', { ...releases, example: '<id> --csv-file prices.csv' }),
  change('price-releases remove-item', 'RemovePriceReleaseItem', 'Remove a change from a draft.', releases),
  change('price-releases refresh', 'RefreshPriceRelease', 'Take over prices that changed directly since they were added. The Price Release becomes a draft again.', releases),
  change('price-releases submit', 'SubmitPriceRelease', 'Hand a draft over for review.', releaseDraft),
  change('price-releases withdraw', 'WithdrawPriceRelease', 'Take a Price Release back from review, as a draft.', releaseDraft),
  change('price-releases return', 'ReturnPriceRelease', 'Send a Price Release back to draft, with a comment on what to change.', releaseDraft),
  change('price-releases approve', 'ApprovePriceRelease', 'Approve the version of a Price Release that you reviewed. Nothing goes live yet.', releases),
  liveChange('price-releases publish', 'PublishPriceRelease', 'Publish the version of an approved Price Release that you reviewed. Its prices apply from the Effective Date.', releases),
  read('price-releases get-price-tests', 'GetPriceReleaseTests', 'Run all Price Tests against a Price Release, and list the prices that differ. A published one shows the result it was published with.', priceTests),
  change('price-releases accept-differences', 'AcceptPriceDifferences', 'Declare prices right that differ from what Price Tests expect. Publishing makes them the Expected Prices.', {
    ...priceTests,
    example: '<release-id> --version <version> --reason "Agreed with the client" --file differences.json',
  }),
  change('price-releases withdraw-acceptance', 'WithdrawAcceptance', 'Take back the acceptance of one difference.', { ...priceTests, fetchesReleaseVersion: true }),
  read('price-releases preview-undo', 'PreviewPriceReleaseUndo', 'Show what undoing a published Price Release would do, and the Pricing Version the undo needs.', releases),
  liveChange('price-releases undo', 'UndoPriceRelease', 'Undo a published Price Release. Prices changed since publishing stay as they are.', releases),

  read('price-tests availability', 'GetPriceTestAvailability', 'Say whether Price Tests are switched on.'),
  read('price-tests list', 'GetPriceTests', 'Run all Price Tests against the live prices of this moment, and list them with the result.', priceTests),
  read('price-tests get', 'GetPriceTest', 'Get a Price Test with all its Expected Prices and its version.', priceTests),
  change('price-tests create', 'CreatePriceTest', 'Create a Price Test: a lookup and the net unit price it must return from a day on.', {
    ...priceTests,
    example: '--driver Product=ABC --driver Client="ACME GmbH" --currency EUR --reason "Contract 2027" --file expected-prices.json',
  }),
  change('price-tests update', 'UpdatePriceTest', "Replace the reason and all Expected Prices of a Price Test. What it looks up can't change.", {
    ...priceTests,
    example: '<id> --version <version> --reason "Contract 2027" --file expected-prices.json',
  }),
  change('price-tests delete', 'DeletePriceTest', 'Delete a Price Test.', priceTests),
  read('price-tests export', 'ExportPriceTests', 'Export all Price Tests as CSV, with one row per Expected Price.', { ...priceTests, example: '--save-to price-tests.csv' }),
  read('price-tests preview-import', 'PreviewPriceTestFile', 'Show how many Price Tests a CSV file would add or change, and every problem in it. Nothing is stored.', {
    ...priceTests,
    example: '--csv-file price-tests.csv',
  }),
  change('price-tests import', 'ImportPriceTests', 'Import Price Tests from a CSV file: all of them or none. Tests that are not in the file stay as they are.', {
    ...priceTests,
    example: '--csv-file price-tests.csv',
  }),

  read('pricing-simulators list', 'GetPricingSimulators', 'List pricing simulators.'),
  change('pricing-simulator-items create', 'CreatePricingSimulatorItem', 'Add an item to the pricing simulator.'),
  change('pricing-simulator-items delete', 'SoftDeletePricingSimulatorItem', 'Delete an item from the pricing simulator.'),

  read('leakage-checks availability', 'GetLeakageCheckAvailability', 'Say whether Leakage Checks are switched on.'),
  read('leakage-checks run', 'RunLeakageCheck', 'Compare a CSV of Sales Lines with their Approved Prices. Nothing is stored.', { feature: 'leakage-checks', example: '--csv-file sales.csv' }),
  read('sales-checks availability', 'GetSalesCheckAvailability', 'Say whether sales checks are switched on.'),
  read('sales-checks overview', 'GetSalesCheckOverview', 'Add up the Discrepancy Cases per currency, and show how much of the sales of the last 30 days was checked.', salesChecks),
  read('sales-checks get-settings', 'GetSalesCheckSettings', 'Get the smallest amount per currency from which the daily summary announces a Discrepancy Case.', salesChecks),
  change('sales-checks change-settings', 'ChangeSalesCheckSettings', 'Set the smallest amount per currency from which the daily summary announces a Discrepancy Case.', {
    ...salesChecks,
    example: '--file minimum-amounts.json',
  }),
  change('sales-lines send', 'SendSalesLines', 'Send Sales Lines of confirmed orders or posted invoices to be checked. Sending the same line again replaces it.', {
    ...salesChecks,
    example: '--step ErpOrder --file sales-lines.json',
  }),
  change('sales-lines upload', 'UploadSalesLines', 'Send the Sales Lines of a CSV file to be checked: all of them or none.', {
    ...salesChecks,
    example: '--step Invoice --csv-file invoices.csv',
  }),
  read('sales-lines list-unchecked', 'GetUncheckedSalesLines', "List the Sales Lines of the last 30 days that couldn't be checked, each with the reason.", salesChecks),
  read('discrepancy-cases list', 'GetDiscrepancyCases', 'List Discrepancy Cases, the largest open amount first.', { ...salesChecks, example: '--status Undecided --all' }),
  read('discrepancy-cases get', 'GetDiscrepancyCase', 'Get a Discrepancy Case with its Sales Lines, the price at each Sales Step, what was done and its version.', salesChecks),
  read('discrepancy-cases list-owners', 'GetPossibleCaseOwners', 'List the people who can own and decide Discrepancy Cases.', salesChecks),
  change('discrepancy-cases change-owner', 'ChangeDiscrepancyCaseOwner', 'Give a Discrepancy Case to someone who can decide it. Without --owner-email, it belongs to nobody afterwards.', salesChecks),
  change('discrepancy-cases decide', 'DecideDiscrepancyCase', 'Decide a Discrepancy Case: the price was wrong, it was agreed, or the rule in Grula is wrong. An agreed price needs --approval-reference.', {
    ...salesChecks,
    example: '<id> --version <version> --decision WrongPrice --cause OutdatedPrice --note "Old price in the ERP"',
  }),
  change('discrepancy-cases do-not-pursue', 'DoNotPursueDiscrepancyCase', 'Leave a Wrong Price as it was charged.', salesChecks),
  change('discrepancy-cases mark-corrected', 'MarkDiscrepancyCaseAsCorrected', "Say that a Wrong Price was corrected in a way Grula can't see, such as a credit note without a reference to the invoice.", salesChecks),
  change('discrepancy-cases reopen', 'ReopenDiscrepancyCase', 'Take back the decision about a Discrepancy Case.', salesChecks),
  change('discrepancy-cases check-again', 'CheckDiscrepancyCaseAgain', 'Work out the Approved Prices of a Discrepancy Case again, after a rule was corrected.', salesChecks),
  read('rebates availability', 'GetRebateAvailability', 'Say whether Rebates are switched on.'),
  read('rebates overview', 'GetRebateOverview', 'Add up per currency what is ready to settle and what is approved but not credited yet.', rebates),
  read('rebate-agreements list', 'GetRebateAgreements', 'List Rebate Agreements with their current Rebate Period.', { ...rebates, example: '--ready-to-settle --all' }),
  read('rebate-agreements get', 'GetRebateAgreement', 'Get a Rebate Agreement with its terms, its Rebate Periods, its Rebate Settlements and its version.', rebates),
  change('rebate-agreements create', 'CreateRebateAgreement', 'Create a Rebate Agreement. It never changes a looked-up price.', {
    ...rebates,
    example:
      '--name "Annual rebate 2027" --customer-name "ACME GmbH" --customer-number C-4711 --currency EUR --start-date 2027-01-01 --kind Percentage --period-length Year --file tiers.json',
  }),
  change('rebate-agreements update', 'ChangeRebateAgreement', 'Replace the terms of a Rebate Agreement. They apply to every Rebate Period that is not approved yet.', rebates),
  change('rebate-agreements delete', 'DeleteRebateAgreement', 'Delete a Rebate Agreement that has no Rebate Settlement yet.', rebates),
  read('rebate-agreements export-purchases', 'ExportRebatePurchases', 'Export the invoice lines that count in the Rebate Period starting on a day (CSV).', {
    ...rebates,
    example: '<id> 2027-01-01 --save-to purchases.csv',
  }),
  change('rebate-settlements approve', 'ApproveRebateSettlement', 'Approve what a Rebate Period that is over has earned. Another --amount needs a --reason. Grula pays nothing out.', {
    ...rebates,
    example: '<id> --version <version> --period-from 2027-01-01 --calculated-amount 3600',
  }),
  change('rebate-settlements record-credit-note', 'RecordRebateCreditNote', 'Record the number of the credit note that was issued in the ERP for a Rebate Settlement.', {
    ...rebates,
    example: '<id> <settlement-id> --version <version> --credit-note CN-1001',
  }),
  change('rebate-settlements withdraw', 'WithdrawRebateSettlement', 'Take back a Rebate Settlement, so that its Rebate Period can be settled again.', rebates),
  read('impact-simulations availability', 'GetImpactSimulationAvailability', 'Say whether Impact Simulations and Lookup Simulations are switched on.'),
  read('impact-simulations run', 'RunImpactSimulation', 'Compare what a CSV of Sales Lines would bring in at current and at Proposed Prices. Nothing is stored.', {
    ...simulations,
    example: '--csv-file sales.csv --current-date 2026-12-31 --price-release-id <id>',
  }),
  read('lookup-simulations run', 'RunLookupSimulation', 'Compare current and Proposed Prices for what was looked up in the last days. Nothing is stored.', {
    ...simulations,
    example: '--days 7 --current-date 2026-12-31 --proposed-date 2027-01-01',
  }),

  read('lookup-analytics summary', 'GetPriceLookupSummary', 'Summarize the price lookups of the last 3 months.'),
  read('lookup-analytics events', 'GetPriceLookupEvents', 'List recorded price lookups.', { countsPagesFromZero: true }),
  read('lookup-analytics top-combinations', 'GetTopDriverCombinations', 'List the driver values looked up most often.', {
    example: '--period Last7Days',
    countsPagesFromZero: true,
  }),
  read('lookup-analytics daily', 'GetDailyStats', 'Get price lookup statistics per day.', { example: '--from 2026-12-01 --to 2026-12-31' }),
  read('lookup-analytics hourly', 'GetHourlyStats', 'Get price lookup statistics per hour.', { example: '--from 2026-12-30 --to 2026-12-31' }),
  read('lookup-analytics monthly-usage', 'GetMonthlyUsage', 'Get the number of price lookups per month.', { example: '--months 3' }),
  read('lookup-analytics guardrail-hits', 'GetGuardrailStats', 'Get how often guardrails changed a price, per day.', { example: '--from 2026-12-01 --to 2026-12-31' }),
  read('lookup-analytics failures', 'GetFailureStats', 'Get price lookups that failed or found no price, per day.', { example: '--from 2026-12-01 --to 2026-12-31' }),
  read('lookup-analytics no-price', 'GetNullPriceDriverCombinations', 'List the driver values for which no price was found.', {
    example: '--from 2026-12-01 --to 2026-12-31',
    countsPagesFromZero: true,
  }),

  read('alert-rules list', 'GetAlertRules', 'List alert rules.'),
  read('alert-rules get', 'GetAlertRule', 'Get an alert rule.'),
  change('alert-rules create', 'CreateAlertRule', 'Create an alert rule.'),
  change('alert-rules update', 'UpdateAlertRule', 'Replace an alert rule.'),
  change('alert-rules delete', 'SoftDeleteAlertRule', 'Delete an alert rule.'),
  read('alerts list', 'GetAlertInstances', 'List alerts that were raised.'),
  read('alerts get', 'GetAlertInstance', 'Get an alert that was raised.'),

  read('webhook-endpoints list', 'GetWebhookEndpoints', 'List Webhook Endpoints.'),
  read('webhook-endpoints get', 'GetWebhookEndpoint', 'Get a Webhook Endpoint.'),
  change('webhook-endpoints create', 'CreateWebhookEndpoint', 'Register a Webhook Endpoint. Its signing secret is written to a new file and never printed.', {
    returnsSecret: true,
    example: '--url https://example.com/hooks/grula --secret-file ./grula-webhook-secret',
  }),
  change('webhook-endpoints rotate-secret', 'RotateWebhookEndpointSecret', 'Replace the signing secret. The old one stops working at once, and the new one is written to a new file.', {
    returnsSecret: true,
    example: '<id> --secret-file ./grula-webhook-secret',
  }),
  change('webhook-endpoints test', 'SendTestWebhook', 'Send a test notification and report what came back.'),
  change('webhook-endpoints delete', 'DeleteWebhookEndpoint', 'Delete a Webhook Endpoint.'),

  read('organizations list', 'GetOrganizations', 'List the Organizations you belong to.'),
  read('organizations role', 'GetMyMembership', 'Get your Role in an Organization and what it allows.'),
  read('environments list', 'GetEnvironments', 'List the Environments of an Organization.'),
];

export const signedInOnlyOperations: OperationId[] = [
  'CreatePersonalAccessToken',
  'GetPersonalAccessTokens',
  'RevokePersonalAccessToken',
  'InvalidatePriceCache',
  'GetPriceCacheStatus',
  'GetMemberships',
  'ChangeMembershipRole',
  'RemoveMembership',
];

export const signInPageOperations: OperationId[] = ['ProvisionUser', 'GetSignInOptions'];

export const availabilityOperations: Record<Feature, OperationId> = {
  'price-releases': 'GetPriceReleaseAvailability',
  'price-tests': 'GetPriceTestAvailability',
  'price-files': 'GetPriceFileAvailability',
  'customer-deals': 'GetCustomerDealAvailability',
  'leakage-checks': 'GetLeakageCheckAvailability',
  'sales-checks': 'GetSalesCheckAvailability',
  rebates: 'GetRebateAvailability',
  'impact-simulations': 'GetImpactSimulationAvailability',
};
