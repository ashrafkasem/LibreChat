import debounce from 'lodash/debounce';
import React, { createContext, useContext, useState, useMemo, useEffect } from 'react';
import { EModelEndpoint, isAgentsEndpoint, isAssistantsEndpoint } from 'librechat-data-provider';
import type * as t from 'librechat-data-provider';
import type { Endpoint, SelectedValues } from '~/common';
import {
  useAgentDefaultPermissionLevel,
  useSelectorEffects,
  useKeyDialog,
  useEndpoints,
  useSetIndexOptions,
} from '~/hooks';
import { useAgentsMapContext, useAssistantsMapContext } from '~/Providers';
import { useGetEndpointsQuery, useListAgentsQuery } from '~/data-provider';
import { useModelSelectorChatContext } from './ModelSelectorChatContext';
import useSelectMention from '~/hooks/Input/useSelectMention';
import { filterItems } from './utils';
// CUSTOM - Added permissions check
import { useMockPermissions } from '~/hooks/Endpoint/mockApi';
import { updateLastSelectedModel } from '~/utils';

type ModelSelectorContextType = {
  // State
  searchValue: string;
  selectedValues: SelectedValues;
  endpointSearchValues: Record<string, string>;
  searchResults: (t.TModelSpec | Endpoint)[] | null;
  // LibreChat
  modelSpecs: t.TModelSpec[];
  mappedEndpoints: Endpoint[];
  agentsMap: t.TAgentsMap | undefined;
  assistantsMap: t.TAssistantsMap | undefined;
  endpointsConfig: t.TEndpointsConfig;

  // Functions
  endpointRequiresUserKey: (endpoint: string) => boolean;
  setSelectedValues: React.Dispatch<React.SetStateAction<SelectedValues>>;
  setSearchValue: (value: string) => void;
  setEndpointSearchValue: (endpoint: string, value: string) => void;
  handleSelectSpec: (spec: t.TModelSpec) => void;
  handleSelectEndpoint: (endpoint: Endpoint) => void;
  handleSelectModel: (endpoint: Endpoint, model: string) => void;
} & ReturnType<typeof useKeyDialog>;

const ModelSelectorContext = createContext<ModelSelectorContextType | undefined>(undefined);

export function useModelSelectorContext() {
  const context = useContext(ModelSelectorContext);
  if (context === undefined) {
    throw new Error('useModelSelectorContext must be used within a ModelSelectorProvider');
  }
  return context;
}

interface ModelSelectorProviderProps {
  children: React.ReactNode;
  startupConfig: t.TStartupConfig | undefined;
}

export function ModelSelectorProvider({ children, startupConfig }: ModelSelectorProviderProps) {
  const agentsMap = useAgentsMapContext();
  const assistantsMap = useAssistantsMapContext();
  const { data: endpointsConfig } = useGetEndpointsQuery();
  const { endpoint, model, spec, agent_id, assistant_id, conversation, newConversation } =
    useModelSelectorChatContext();
  const modelSpecs = useMemo(() => {
    const specs = startupConfig?.modelSpecs?.list ?? [];
    if (!agentsMap) {
      return specs;
    }

    /**
     * Filter modelSpecs to only include agents the user has access to.
     * Use agentsMap which already contains permission-filtered agents (consistent with other components).
     */
    return specs.filter((spec) => {
      if (spec.preset?.endpoint === EModelEndpoint.agents && spec.preset?.agent_id) {
        return spec.preset.agent_id in agentsMap;
      }
      /** Keep non-agent modelSpecs */
      return true;
    });
  }, [startupConfig, agentsMap]);

  const permissionLevel = useAgentDefaultPermissionLevel();
  const { data: agents = null } = useListAgentsQuery(
    { requiredPermission: permissionLevel },
    {
      select: (data) => data?.data,
    },
  );
  // ORIGINAL CODE - WITHOUT PERMISSION CHECK
  // const { mappedEndpoints, endpointRequiresUserKey } = useEndpoints({
  //   agents,
  //   assistantsMap,
  //   startupConfig,
  //   endpointsConfig,
  // });

  // CUSTOM - Added permissions check
  const { mappedEndpoints: originalMappedEndpoints, endpointRequiresUserKey } = useEndpoints({
    agents,
    assistantsMap,
    startupConfig,
    endpointsConfig,
  });
  // ===================================================
  // CUSTOM - Check permissions API status
  // If API returns error or null, set mappedEndpoints to empty array
  // ===================================================
  const {
    error: permissionsError,
    data: permissionsData,
    providers,
    modelsByProvider,
    isLoading: permissionsLoading,
  } = useMockPermissions();
  const mappedEndpoints = useMemo(() => {
    // If API returned error or null data, return empty array
    if (permissionsError || !permissionsData) {
      return [];
    }
    // Otherwise return original mappedEndpoints
    return originalMappedEndpoints;
  }, [originalMappedEndpoints, permissionsError, permissionsData]);
  // ===================================================

  const { onSelectEndpoint, onSelectSpec } = useSelectMention({
    // presets,
    modelSpecs,
    conversation,
    assistantsMap,
    endpointsConfig,
    newConversation,
    returnHandlers: true,
  });

  // State
  const [selectedValues, setSelectedValues] = useState<SelectedValues>(() => {
    let initialModel = model || '';
    if (isAgentsEndpoint(endpoint) && agent_id) {
      initialModel = agent_id;
    } else if (isAssistantsEndpoint(endpoint) && assistant_id) {
      initialModel = assistant_id;
    }
    return {
      endpoint: endpoint || '',
      model: initialModel,
      modelSpec: spec || '',
    };
  });
  useSelectorEffects({
    agentsMap,
    conversation: endpoint
      ? ({
          endpoint: endpoint ?? null,
          model: model ?? null,
          spec: spec ?? null,
          agent_id: agent_id ?? null,
          assistant_id: assistant_id ?? null,
        } as any)
      : null,
    assistantsMap,
    setSelectedValues,
  });

  // ===================================================
  // CUSTOM - Validate and reset model when permissions load
  // If the selected model from localStorage is not in allowed models,
  // reset it to the first allowed model
  // ===================================================
  const { setOption } = useSetIndexOptions();
  useEffect(() => {
    // Don't validate while permissions are still loading
    if (permissionsLoading) {
      return;
    }

    // Don't validate if API failed or no permissions data
    if (permissionsError || !permissionsData || !providers || !modelsByProvider) {
      return;
    }

    // Skip validation for agents/assistants endpoints
    if (
      !endpoint ||
      isAgentsEndpoint(endpoint) ||
      isAssistantsEndpoint(endpoint) ||
      endpoint === EModelEndpoint.azureAssistants
    ) {
      return;
    }

    // Skip if no model is selected
    if (!model) {
      return;
    }

    // Check if endpoint is in allowed providers
    const providersSet = new Set(providers);
    if (!providersSet.has(endpoint as EModelEndpoint)) {
      // Endpoint not allowed - switch to first allowed endpoint
      if (providers.length > 0 && onSelectEndpoint) {
        const firstAllowedEndpoint = providers[0] as EModelEndpoint;
        const endpointData = mappedEndpoints.find((ep) => ep.value === firstAllowedEndpoint);
        const availableModels = endpointData?.models?.map((m) => m.name) ?? [];
        const allowedModelsForEndpoint = modelsByProvider[firstAllowedEndpoint] ?? [];

        // Find intersection of allowed and available models
        const allowedModelsSet = new Set(allowedModelsForEndpoint);
        const validModels = availableModels.filter(
          (m) => allowedModelsForEndpoint.length === 0 || allowedModelsSet.has(m),
        );

        if (validModels.length > 0 || allowedModelsForEndpoint.length === 0) {
          const firstValidModel = validModels[0] ?? availableModels[0] ?? '';
          if (firstValidModel) {
            // Use onSelectEndpoint to properly switch endpoints
            onSelectEndpoint(firstAllowedEndpoint, { model: firstValidModel });
            // Update localStorage
            updateLastSelectedModel({
              endpoint: firstAllowedEndpoint,
              model: firstValidModel,
            });
            // Update selectedValues to keep UI in sync
            setSelectedValues((prev) => ({
              ...prev,
              endpoint: firstAllowedEndpoint,
              model: firstValidModel,
            }));
          }
        }
      }
      return;
    }

    // Check if current model is in allowed models for this endpoint
    const allowedModels = modelsByProvider[endpoint];
    if (allowedModels && allowedModels.length > 0) {
      if (!allowedModels.includes(model)) {
        // Current model is not allowed - find intersection between:
        // 1. Allowed models from API permissions
        // 2. Available models from LibreChat
        const endpointData = mappedEndpoints.find((ep) => ep.value === endpoint);
        const availableModels = endpointData?.models?.map((m) => m.name) ?? [];
        // Find models that exist in BOTH allowed and available lists
        const allowedModelsSet = new Set(allowedModels);
        const validModels = availableModels.filter((m) => allowedModelsSet.has(m));
        // Reset to first valid model that exists in both lists
        if (validModels.length > 0) {
          const firstValidModel = validModels[0];
          setOption('model')(firstValidModel);
          // Update localStorage
          updateLastSelectedModel({
            endpoint,
            model: firstValidModel,
          });
          // Also update selectedValues to keep UI in sync
          setSelectedValues((prev) => ({
            ...prev,
            model: firstValidModel,
          }));
        }
        // If no intersection found, don't reset (let useRequiresPermission handle blocking)
      }
    }
  }, [
    permissionsLoading,
    permissionsError,
    permissionsData,
    providers,
    modelsByProvider,
    endpoint,
    model,
    mappedEndpoints,
    setOption,
    setSelectedValues,
    onSelectEndpoint,
  ]);
  // ===================================================

  const [searchValue, setSearchValueState] = useState('');
  const [endpointSearchValues, setEndpointSearchValues] = useState<Record<string, string>>({});

  const keyProps = useKeyDialog();

  /** Memoized search results */
  const searchResults = useMemo(() => {
    if (!searchValue) {
      return null;
    }
    const allItems = [...modelSpecs, ...mappedEndpoints];
    return filterItems(allItems, searchValue, agentsMap, assistantsMap || {});
  }, [searchValue, modelSpecs, mappedEndpoints, agentsMap, assistantsMap]);

  const setDebouncedSearchValue = useMemo(
    () =>
      debounce((value: string) => {
        setSearchValueState(value);
      }, 200),
    [],
  );
  const setEndpointSearchValue = (endpoint: string, value: string) => {
    setEndpointSearchValues((prev) => ({
      ...prev,
      [endpoint]: value,
    }));
  };

  const handleSelectSpec = (spec: t.TModelSpec) => {
    let model = spec.preset.model ?? null;
    onSelectSpec?.(spec);
    if (isAgentsEndpoint(spec.preset.endpoint)) {
      model = spec.preset.agent_id ?? '';
    } else if (isAssistantsEndpoint(spec.preset.endpoint)) {
      model = spec.preset.assistant_id ?? '';
    }
    setSelectedValues({
      endpoint: spec.preset.endpoint,
      model,
      modelSpec: spec.name,
    });
  };

  const handleSelectEndpoint = (endpoint: Endpoint) => {
    if (!endpoint.hasModels) {
      if (endpoint.value) {
        onSelectEndpoint?.(endpoint.value);
      }
      setSelectedValues({
        endpoint: endpoint.value,
        model: '',
        modelSpec: '',
      });
    }
  };

  const handleSelectModel = (endpoint: Endpoint, model: string) => {
    if (isAgentsEndpoint(endpoint.value)) {
      onSelectEndpoint?.(endpoint.value, {
        agent_id: model,
        model: agentsMap?.[model]?.model ?? '',
      });
    } else if (isAssistantsEndpoint(endpoint.value)) {
      onSelectEndpoint?.(endpoint.value, {
        assistant_id: model,
        model: assistantsMap?.[endpoint.value]?.[model]?.model ?? '',
      });
    } else if (endpoint.value) {
      onSelectEndpoint?.(endpoint.value, { model });
    }
    setSelectedValues({
      endpoint: endpoint.value,
      model,
      modelSpec: '',
    });
  };

  const value = {
    // State
    searchValue,
    searchResults,
    selectedValues,
    endpointSearchValues,
    // LibreChat
    agentsMap,
    modelSpecs,
    assistantsMap,
    mappedEndpoints,
    endpointsConfig,

    // Functions
    handleSelectSpec,
    handleSelectModel,
    setSelectedValues,
    handleSelectEndpoint,
    setEndpointSearchValue,
    endpointRequiresUserKey,
    setSearchValue: setDebouncedSearchValue,
    // Dialog
    ...keyProps,
  };

  return <ModelSelectorContext.Provider value={value}>{children}</ModelSelectorContext.Provider>;
}
