import { Tabs } from "@mantine/core";
import {
	CollectionContentsDocument,
	type CollectionContentsInput,
	MediaLot,
	type UserCollectionsListQuery,
	UserMetadataListDocument,
	type UserMetadataListInput,
} from "@ryot/generated/graphql/backend/graphql";
import { changeCase } from "@ryot/ts-utils";
import { useQueries } from "@tanstack/react-query";
import { useUserPreferences } from "~/lib/shared/hooks";
import { clientGqlService, queryFactory } from "~/lib/shared/react-query";

type Collection =
	UserCollectionsListQuery["userCollectionsList"]["response"][number];

const ALL_TAB = "all";

/**
 * With a `lot`, only the collections that contain it, counting only its items.
 */
export const useCollectionsByLot = (
	collections: Collection[],
	lot: MediaLot | null,
) => {
	const inputs = collections.map(
		(c): CollectionContentsInput => ({
			search: { take: 1 },
			collectionId: c.id,
			filter: lot ? { metadata: { lot } } : undefined,
		}),
	);

	const results = useQueries({
		queries: inputs.map((input) => ({
			enabled: Boolean(lot),
			queryKey: queryFactory.collections.collectionContents(input).queryKey,
			queryFn: () =>
				clientGqlService.request(CollectionContentsDocument, { input }),
		})),
	});

	if (!lot) return { collections, isLoading: false };

	return {
		// placeholder data is the previous tab's
		isLoading: results.some((r) => r.isPending || r.isPlaceholderData),
		collections: collections
			.map((c, idx) => ({
				...c,
				count:
					results[idx].data?.collectionContents.response.results.details
						.totalItems || 0,
			}))
			.filter((c) => c.count > 0),
	};
};

export const CollectionLotTabs = (props: {
	lot: MediaLot | null;
	onChange: (lot: MediaLot | null) => void;
}) => {
	const userPreferences = useUserPreferences();

	const enabledLots = [...userPreferences.featuresEnabled.media.specific].sort(
		(a, b) =>
			Number(b === MediaLot.VideoGame) - Number(a === MediaLot.VideoGame),
	);

	const results = useQueries({
		queries: enabledLots.map((lot) => {
			const input: UserMetadataListInput = { lot, search: { take: 1 } };
			return {
				queryKey: queryFactory.media.userMetadataList(input).queryKey,
				queryFn: () =>
					clientGqlService
						.request(UserMetadataListDocument, { input })
						.then((data) => data.userMetadataList),
			};
		}),
	});

	const lots = enabledLots.filter(
		(lot, idx) =>
			lot === props.lot ||
			(results[idx].data?.response.details.totalItems || 0) > 0,
	);

	if (lots.length < 2 && !props.lot) return null;

	return (
		<Tabs
			variant="outline"
			value={props.lot || ALL_TAB}
			onChange={(value) =>
				props.onChange(lots.find((lot) => lot === value) || null)
			}
		>
			<Tabs.List>
				<Tabs.Tab value={ALL_TAB}>All</Tabs.Tab>
				{lots.map((lot) => (
					<Tabs.Tab key={lot} value={lot}>
						{changeCase(lot)}
					</Tabs.Tab>
				))}
			</Tabs.List>
		</Tabs>
	);
};
