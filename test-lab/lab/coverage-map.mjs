// Which backend functions (repo/base44/functions/<name>) belong to which app stage.
// Coverage per stage = how many of its functions at least one lab test runs.
// Functions that are not part of the customer journey (backups, QA, GitHub,
// meetings, user admin, SharePoint sync tools) are listed under `platform` and
// do not count toward any stage.

export const STAGE_FUNCTIONS = {
  leads: [
    'parseOutlookLeadEmail', 'pollOutlookInboxForLeads', 'generateLeadNumber', 'backfillLeadNumbers', 'hdLeadCreate', 'hdLeadIntake', 'import-meta-lead',
    'claimLeadAssignment', 'notifyLeadActivity', 'notifyLeadNudge', 'notifyLeadReassigned', 'notifyStaleNewLeads', 'staleLadReminder', 'sendLeadCleanupReminder',
    'notifyDataAdminDuplicates', 'remediateCustomerLeadRefs', 'getLeadActivities', 'getRepConfig', 'getUncalledLeadsReport', 'autoProgressLead',
    'assignLeaveCoverage', 'revertLeaveCoverage', 'bulkFillLeadLocations', 'geocodeAddresses', 'suggestAddresses', 'notifyNewLeadOrSoldQuote',
    // AI phone calls (Vapi)
    'enqueueLeadForAICall', 'processAICallQueue', 'processLeadCallOutcome', 'receiveVapiCallWebhook', 'retryFailedLeadCall', 'cancelQueuedLeadCall',
    'clearAICallQueue', 'bulkDeleteAICallQueueRows', 'startLeadQualificationCall', 'transferQualifiedLead', 'bookAICallAppointment', 'vapiBookAppointment',
    'vapiCheckAvailability', 'saveAICallingSettings', 'saveAICallingStores', 'getAICallDetails', 'getAICallListenUrl', 'getAICallRecordingUrl',
    'getAICallingAnalytics', 'getAICallingDashboard',
  ],
  quotes: [
    'createQuoteFromLead', 'notifySiteVisit', 'getConsultantRoutes', 'saveQuoteLineItems', 'onServiceLineItemChange', 'generateQuotePDF', 'getQuotePdfUrl',
    'trackAndRedirectPdf', 'sendQuoteEmail', 'createQuoteSendSnapshot', 'sendQuoteFollowUp', 'processQuoteLifecycle', 'archiveQuote', 'cancelQuote',
    'restoreQuote', 'requestQuoteReactivation', 'decideQuoteReactivation', 'reactivateQuote', 'mergeQuotes', 'recordQuoteView', 'getPublicQuoteData',
    'getPublicQuoteComments', 'submitPublicQuoteComment', 'notifyQuoteApprovalRequest', 'notifyApprovalDecision', 'cleanupInactiveQuotes',
    'syncLeadContactToQuotes', 'syncCustomerNameToQuotes', 'logQuoteActivity', 'analyzeCompetingQuote', 'interpretQuoteAttachments',
    'notifyAdminCustomLineItemPending', 'notifyCustomLineItemStaleApproval', 'notifyOnCustomLineItemChange', 'notifyAdminServiceCatalogSuggestion',
    'reviewServiceCatalogSuggestion', 'saveServiceDescriptionPreferences', 'traceDrawing',
  ],
  contract: [
    'lockContractValue', 'enforceContractValueLock', 'reconcileContractValueLocks', 'correctContractValue', 'submitCustomerSignature', 'sendContractPDF',
    'getContractPdfUrl', 'sendSignedContractNotification', 'notifyQuoteSold', 'syncLeadStatusOnQuoteSold', 'exportSoldQuoteDocuments',
    'createSharePointCustomerFolder', 'restoreAutoArchivedSoldJobs',
  ],
  payments: [
    'autoPopulatePayments', 'notifyPaymentMilestones', 'notifyPaymentVerification', 'sendPaymentVerificationEmail', 'checkStalePaymentAction',
    'createCheckout', 'createSetupIntent', 'saveCardToVault', 'getStripePublishableKey', 'updateFinancialFields',
  ],
  scheduling: [
    'checkSchedulingReadiness', 'updateSchedulingStep', 'flagSchedulingScopeChange', 'rescheduleContractorTasks', 'notifyJobStartDate', 'notifyTradeScheduled',
    'alertUnsentTradeScopes', 'notifyUpcomingTaskDue', 'notifySchedulingIfMaterialsComplete', 'notifySchedulingMaterialsArrived', 'weeklyDeliveryStartReminder',
    'notifyCustomerDeliveryDate', 'findBestAppointment', 'syncTimeOffToRepCapacity', 'getOutlookCalendarEvents', 'getOutlookConnectionStatus',
  ],
  materials: [
    'generateRoughMaterialsOnP1', 'saveRoughMaterials', 'validateRoughMaterials', 'generateRoughMaterialDelta', 'approveRoughMaterialsManually',
    'updateRoughMaterialSheet', 'deleteRoughMaterialList', 'captureRoughMaterialLearnings', 'recordRoughMaterialGenerationTime', 'watchRoughMaterialRun',
    'rmAgentChat', 'getRoughMaterialCatalog', 'checkRoughMaterialPriceChanges', 'notifyPmRoughMaterialsReady', 'notifyPurchasingRoughMaterialsApproved',
    'sendRoughMaterialsEmail', 'submitMaterialRequest', 'updateMaterialRequestStatus', 'materialOrderReminder', 'alertOverdueMaterials',
    'alertDeliveryRisk7Days', 'alertPurchasingReadiness14Days', 'alertUnapprovedPO10Days', 'generatePOPdf', 'sendPOEmail', 'createOutlookDraftWithPO',
    'mergePurchaseOrders', 'notifyPOApprovalRequest', 'notifyPOOrderers', 'getPurchasingRoleCCEmails', 'notifyMaterialETA', 'notifyETAChange',
    'notifyMaterialsCompletion', 'processReturn', 'logMaterialLineItemChange', 'sendMaterialChangeSummary', 'sendMaterialListEmail', 'notifyHighMaterialCost',
    'getHighMaterialCostQuotes', 'linkAddonMaterialOrders', 'weeklyMissingMaterialsReport', 'lookupHomeDepotUnitPrice', 'searchHomeDepotProduct',
    'reconcileAfsMissingSku', 'investigateMaterialLineItemRefs',
  ],
  jobs: [
    'createInstallerScopeLink', 'getInstallerScope', 'sendScopePDF', 'getTradeScopePdfUrl', 'getScopePanelData', 'matchInstallersToSubcontractors',
    'notifyContractorJobAssigned', 'notifyUnacceptedJobs', 'notifyProjectManagerAssigned', 'notifyTaskAssigned', 'sendJobReply', 'notifyPermitRequired',
    'notifyDocumentationFlagged', 'checkCredentialExpiry', 'notifyBadgeExpiry', 'notifyFinanceOfNonCompliance', 'generateEscalationReport',
    'weeklyEscalationSummary', 'notifyScopeReviewApproved',
  ],
  finance: [
    'populateCommissionOnVerification', 'backfillSoldCommissions', 'getSubcontractorInvoicing', 'getSubcontractorPayables', 'sendConsultantInvoice',
    'sendConsultantBatchInvoice', 'sendConsultantUploadedInvoice', 'getConsultantBillingWindow', 'notifyConsultantPaymentVerified', 'financeWeeklyDigest',
    'exportFinancialReportsToSharePoint', 'getReportingOverview', 'getQuoteStats', 'createAfsAddon', 'weeklyRepSummaryEmail',
  ],
  after: [
    'notifySupportRequest', 'replySupportTicket', 'inboundEmail', 'fetchInboundReplyBody', 'resendInboundWebhook', 'resendEmailStatusWebhook',
    'requestVocReview', 'processVocResponse', 'hdSurveyQuestionnaires', 'hdLeadStatus', 'hdSfiStatus', 'hdSfiOrderOutbound', 'deleteLeadCascade',
    'deleteMyAccount', 'queueEmail', 'processQueuedEmails', 'cancelQueuedEmail', 'submitQueuedEmailNow',
  ],
};

export const STAGE_OF = Object.fromEntries(Object.entries(STAGE_FUNCTIONS).flatMap(([k, fns]) => fns.map((f) => [f, k])));
