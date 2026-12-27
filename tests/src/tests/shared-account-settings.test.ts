import {
	BackgroundJob,
	CompleteTwoFactorSetupDocument,
	CreateOrUpdateUserIntegrationDocument,
	CreateUserNotificationPlatformDocument,
	DeleteUserDocument,
	DeleteUserIntegrationDocument,
	DeleteUserNotificationPlatformDocument,
	DeployBackgroundJobDocument,
	DisableTwoFactorDocument,
	GenerateLogDownloadUrlDocument,
	GetPasswordChangeSessionDocument,
	InitiateTwoFactorSetupDocument,
	NotificationPlatformLot,
	ProcessAccessLinkDocument,
	RegenerateTwoFactorBackupCodesDocument,
	RegisterUserDocument,
	ResetUserDocument,
	TestUserNotificationPlatformsDocument,
	UpdateUserDocument,
	UpdateUserNotificationPlatformDocument,
	UpdateUserPreferenceDocument,
	UserDetailsDocument,
} from "@ryot/generated/graphql/backend/graphql";
import {
	newCredentials,
	registerPasswordUser,
} from "src/setup/authentication-fixtures";
import { createTestAccessLink } from "src/setup/security-database";
import {
	createCollection,
	getGraphqlClient,
	registerAdminUser,
} from "src/utils";
import { expect, it } from "vitest";

const url = process.env.API_BASE_URL as string;
const client = getGraphqlClient(url);
const headers = (key: string) => ({ Authorization: `Bearer ${key}` });
const denied = (operation: Promise<unknown>) =>
	expect(operation).rejects.toThrow("Direct account sign-in required");

async function editableSession(userId: string) {
	const id = createTestAccessLink(userId, false, true);
	const { processAccessLink } = await client.request(
		ProcessAccessLinkDocument,
		{ input: { id } },
	);
	if (processAccessLink.__typename !== "ProcessAccessLinkResponse")
		throw new Error("Expected an editable session");
	return processAccessLink.apiKey;
}

it("allows shared content edits but reserves preferences and two-factor settings for direct sessions", async () => {
	const user = await registerPasswordUser(client);
	const key = await editableSession(user.userId);
	const shared = headers(key);
	const direct = headers(user.apiKey);
	expect((await createCollection(url, key, "Shared reading")).id).toBeTruthy();
	const { userDetails } = await client.request(UserDetailsDocument, {}, direct);
	if (userDetails.__typename !== "UserDetails") throw new Error("Missing user");
	const input = userDetails.preferences;
	await denied(client.request(UpdateUserPreferenceDocument, { input }, shared));
	await expect(
		client.request(UpdateUserPreferenceDocument, { input }, direct),
	).resolves.toHaveProperty("updateUserPreference", true);
	await denied(client.request(InitiateTwoFactorSetupDocument, {}, shared));
	await denied(
		client.request(
			CompleteTwoFactorSetupDocument,
			{ input: { totpCode: "000000" } },
			shared,
		),
	);
	await denied(client.request(DisableTwoFactorDocument, {}, shared));
	await denied(
		client.request(RegenerateTwoFactorBackupCodesDocument, {}, shared),
	);
});

it("does not delegate account or server administration through an editable link", async () => {
	const [, adminId] = await registerAdminUser(url);
	const shared = headers(await editableSession(adminId));
	const { userId } = await registerPasswordUser(client);
	await denied(
		client.request(
			RegisterUserDocument,
			{ input: { data: { password: newCredentials() } } },
			shared,
		),
	);
	await denied(
		client.request(UpdateUserDocument, { input: { userId } }, shared),
	);
	await denied(
		client.request(
			GetPasswordChangeSessionDocument,
			{ input: { userId } },
			shared,
		),
	);
	await denied(
		client.request(ResetUserDocument, { toResetUserId: userId }, shared),
	);
	await denied(
		client.request(DeleteUserDocument, { toDeleteUserId: userId }, shared),
	);
	await denied(client.request(GenerateLogDownloadUrlDocument, {}, shared));
	await denied(
		client.request(
			DeployBackgroundJobDocument,
			{ jobName: BackgroundJob.PerformBackgroundTasks },
			shared,
		),
	);
});

it("keeps integration and notification settings private on editable links", async () => {
	const { userId } = await registerPasswordUser(client);
	const shared = headers(await editableSession(userId));
	const notificationId = "test-notification";
	await denied(
		client.request(
			CreateOrUpdateUserIntegrationDocument,
			{ input: { extraSettings: { disableOnContinuousErrors: false } } },
			shared,
		),
	);
	await denied(
		client.request(
			DeleteUserIntegrationDocument,
			{ integrationId: "test-integration" },
			shared,
		),
	);
	await denied(
		client.request(
			CreateUserNotificationPlatformDocument,
			{ input: { lot: NotificationPlatformLot.Email } },
			shared,
		),
	);
	await denied(
		client.request(
			UpdateUserNotificationPlatformDocument,
			{ input: { notificationId } },
			shared,
		),
	);
	await denied(
		client.request(
			DeleteUserNotificationPlatformDocument,
			{ notificationId },
			shared,
		),
	);
	await denied(
		client.request(TestUserNotificationPlatformsDocument, {}, shared),
	);
});
