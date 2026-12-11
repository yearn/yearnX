import {deepMerge, fromNormalized, toAddress, toBigInt, toNormalizedBN} from '@lib/utils';
import {CHAINS} from '@lib/utils/tools.chains';

import type {AxiosResponse} from 'axios';
import type {TDict, TNDict} from '@lib/types';
import type {TLLamaPricesEndpointResponse, TPrices, TPricesProps, TPriceTokens} from '@lib/types/context.usePrices';

export const usePricesDefaultProps: TPricesProps = {
	pricingHash: '',
	prices: {},
	getPrice: () => undefined,
	getPrices: () => ({})
};

/**************************************************************************************************
 ** The prepareQueryStringForLlama function will prepare the query string for the llama endpoint.
 ** It will return a string containing the chain name and the token address separated by a colon.
 ** If the chain doesn't have a llamaChainName, it will be ignored.
 ************************************************************************************************/
export function prepareQueryStringForLlama(tokens: TPriceTokens): string {
	const allTokens = [];
	for (const token of tokens) {
		if (!CHAINS[token.chainID]?.llamaChainName) {
			continue;
		}
		allTokens.push(`${CHAINS[token.chainID]?.llamaChainName}:${token.address}`);
	}
	return allTokens.join(',');
}

/**************************************************************************************************
 ** The mergeLlamaResponse function will merge the responses from the llama endpoint. It will return
 ** an object containing the status of the response and the values.
 ** It is used to merge multiple responses from the llama endpoint.
 ************************************************************************************************/
export function mergeLlamaResponse(allPricesFromLlama: PromiseSettledResult<AxiosResponse>[]): {
	status: 'fulfilled' | 'rejected';
	values: TLLamaPricesEndpointResponse;
} {
	const pricesFromLlama = allPricesFromLlama.reduce(
		(acc, current) => {
			if (current.status === 'fulfilled') {
				acc.value.data = deepMerge(acc.value.data, current.value.data) as TLLamaPricesEndpointResponse;
			}
			return acc;
		},
		{status: 'fulfilled', value: {data: {} as TLLamaPricesEndpointResponse}}
	);
	return {
		status: pricesFromLlama.status as 'fulfilled' | 'rejected',
		values: pricesFromLlama.value.data
	};
}

/**************************************************************************************************
 ** The YEARN_SPOT_PRICES_API endpoint is yearn.fi's public, CORS-open proxy to yearn-prices. It
 ** takes a JSON array of `chainName:address` keys (max 50 per request) and is used as a fallback
 ** for tokens DefiLlama doesn't price.
 ************************************************************************************************/
export const YEARN_SPOT_PRICES_API = 'https://yearn.fi/api/prices/spot';
export const YEARN_SPOT_PRICES_BATCH_SIZE = 50;

const YEARN_PRICES_CHAIN_NAMES: TNDict<string> = {
	1: 'ethereum',
	10: 'optimism',
	100: 'gnosis',
	137: 'polygon',
	146: 'sonic',
	250: 'fantom',
	8453: 'base',
	42161: 'arbitrum',
	80094: 'berachain',
	747474: 'katana'
};

export type TYearnSpotPricesResponse = {
	coins?: TDict<{prices?: {price?: number}[]}>;
};

/**************************************************************************************************
 ** The prepareYearnSpotPriceKeys function will return the unique `chainName:address` keys used by
 ** the yearn.fi spot prices endpoint. Tokens on chains it doesn't support are ignored.
 ************************************************************************************************/
export function prepareYearnSpotPriceKeys(tokens: TPriceTokens): string[] {
	const allKeys = new Set<string>();
	for (const token of tokens) {
		const chainName = YEARN_PRICES_CHAIN_NAMES[token.chainID];
		if (!chainName) {
			continue;
		}
		allKeys.add(`${chainName}:${token.address.toLowerCase()}`);
	}
	return [...allKeys];
}

/**************************************************************************************************
 ** The assignYearnSpotPrices function will assign the prices from the yearn.fi spot prices
 ** endpoint to the prices object, only for tokens that don't have a price yet. It will return the
 ** updated prices object.
 ************************************************************************************************/
export function assignYearnSpotPrices(
	pricesFromYearn: PromiseSettledResult<AxiosResponse<TYearnSpotPricesResponse>>[],
	newPrices: TPrices
): TPrices {
	for (const response of pricesFromYearn) {
		if (response.status !== 'fulfilled' || !response.value.data?.coins) {
			continue;
		}
		for (const [chainNameAndTokenAddress, details] of Object.entries(response.value.data.coins)) {
			const [chainName, tokenAddress] = chainNameAndTokenAddress.split(':');
			const chainID = Object.keys(YEARN_PRICES_CHAIN_NAMES).find(
				id => YEARN_PRICES_CHAIN_NAMES[Number(id)] === chainName
			);
			const price = details?.prices?.find(point => (point?.price || 0) > 0)?.price;
			if (!chainID || !tokenAddress || !price) {
				continue;
			}
			if (!newPrices[Number(chainID)]) {
				newPrices[Number(chainID)] = {};
			}
			if (toBigInt(newPrices[Number(chainID)][toAddress(tokenAddress)]?.raw) === 0n) {
				newPrices[Number(chainID)][toAddress(tokenAddress)] = toNormalizedBN(fromNormalized(price, 6), 6);
			}
		}
	}
	return newPrices;
}

/**************************************************************************************************
 ** The assignLlamaPrices function will assign the prices from the llama endpoint to the prices
 ** object. It will return the updated prices object.
 ************************************************************************************************/
export function assignLlamaPrices(
	pricesFromLlama: {status: 'fulfilled' | 'rejected'; values: TLLamaPricesEndpointResponse},
	newPrices: TPrices
): TPrices {
	const storedChainsToID: TDict<number> = {};
	if (pricesFromLlama.status === 'fulfilled' && pricesFromLlama.values) {
		const {coins} = pricesFromLlama.values;
		if (!coins) {
			return newPrices;
		}
		for (const [chainNameAndTokenAddress, details] of Object.entries(coins)) {
			const [chainName, tokenAddress] = chainNameAndTokenAddress.split(':');

			let chainID = storedChainsToID[chainName];
			if (!storedChainsToID[chainName]) {
				const chain = Object.values(CHAINS).find(chain => chain?.llamaChainName === chainName);
				if (!chain) {
					continue;
				}
				storedChainsToID[chainName] = chain.id;
				chainID = chain.id;
			}

			const normalizedPrice = toNormalizedBN(fromNormalized(details.price || 0, 6), 6);
			if (!newPrices[chainID]) {
				newPrices[chainID] = {};
			}
			newPrices[chainID][tokenAddress] = normalizedPrice;
		}
	}
	return newPrices;
}
