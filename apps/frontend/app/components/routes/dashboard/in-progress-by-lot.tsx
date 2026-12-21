import { Stack, Text } from "@mantine/core";
import {
	CollectionContentsDocument,
	type CollectionContentsInput,
	CollectionContentsSortBy,
	GraphqlSortOrder,
	MediaLot,
} from "@ryot/generated/graphql/backend/graphql";
import { changeCase } from "@ryot/ts-utils";
import { useQueries } from "@tanstack/react-query";
import { DisplayCollectionEntity, SkeletonLoader } from "~/components/common";
import { ApplicationGrid } from "~/components/common/layout";
import { useUserCollections, useUserPreferences } from "~/lib/shared/hooks";
import { clientGqlService, queryFactory } from "~/lib/shared/react-query";

export const InProgressByLot = (props: { take?: number | null }) => {
	const userCollections = useUserCollections();
	const userPreferences = useUserPreferences();

	const collectionId = userCollections.find(
		(c) => c.name === "In Progress",
	)?.id;
	const lots = [...userPreferences.featuresEnabled.media.specific].sort(
		(a, b) =>
			Number(b === MediaLot.VideoGame) - Number(a === MediaLot.VideoGame),
	);

	const inputs = lots.map(
		(lot): CollectionContentsInput => ({
			collectionId: collectionId || "",
			filter: { metadata: { lot } },
			search: { take: props.take },
			sort: {
				order: GraphqlSortOrder.Desc,
				by: CollectionContentsSortBy.LastUpdatedOn,
			},
		}),
	);

	const results = useQueries({
		queries: inputs.map((input) => ({
			enabled: Boolean(collectionId),
			queryKey: queryFactory.collections.collectionContents(input).queryKey,
			queryFn: () =>
				clientGqlService.request(CollectionContentsDocument, { input }),
		})),
	});

	if (!collectionId || results.some((r) => !r.data)) return <SkeletonLoader />;

	const groups = lots
		.map((lot, idx) => ({
			lot,
			items:
				results[idx].data?.collectionContents.response.results.items || [],
		}))
		.filter((g) => g.items.length > 0);

	if (groups.length === 0)
		return <Text c="dimmed">No media in progress.</Text>;

	return groups.map((g) => (
		<Stack key={g.lot} gap="xs">
			<Text fz="lg" fw="bold" c="dimmed">
				{changeCase(g.lot)}
			</Text>
			<ApplicationGrid>
				{g.items.map((lm) => (
					<DisplayCollectionEntity
						key={lm.entityId}
						entityId={lm.entityId}
						entityLot={lm.entityLot}
					/>
				))}
			</ApplicationGrid>
		</Stack>
	));
};
