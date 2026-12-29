/** @jest-environment jsdom */
// TEMPORARY verification test (not part of the repo): mirrors the app's
// RootModalNavigator -> ModalFlowNavigator structure to observe which params
// actually reach leaf screens for notification payloads.
import type { ComponentType } from 'react';

import {
  BaseNavigationContainer,
  createNavigationContainerRef,
  createNavigatorFactory,
  StackRouter,
  useNavigationBuilder,
  type ParamListBase,
} from '@react-navigation/core';
import { act, render } from '@testing-library/react';

import appGlobals from '../appGlobals';
import platformEnv from '../platformEnv';
import {
  EModalRoutes,
  EModalSignatureConfirmRoutes,
  EModalWebViewRoutes,
  ERootRoutes,
} from '../routes';

import { navigateToNotificationDetailByLocalParams } from './notificationsUtils';

jest.mock('@react-navigation/native', () => {
  const core = jest.requireActual<typeof import('@react-navigation/core')>(
    '@react-navigation/core',
  );
  return {
    CommonActions: core.CommonActions,
    StackActions: core.StackActions,
  };
});

jest.mock('../eventBus/appEventBus', () => ({
  EAppEventBusNames: {
    SwitchDiscoveryTabInNative: 'SwitchDiscoveryTabInNative',
    ShowNotificationPageNavigation: 'ShowNotificationPageNavigation',
  },
  appEventBus: { emit: jest.fn(), on: jest.fn() },
}));

jest.mock('./openUrlUtils', () => ({ openUrlExternal: jest.fn() }));

jest.mock('./timerUtils', () => ({
  __esModule: true,
  default: {
    ...jest.requireActual<typeof import('./timerUtils')>('./timerUtils')
      .default,
    wait: jest.fn(async () => undefined),
  },
}));

function TestStack(props: Parameters<typeof useNavigationBuilder>[1]) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(
    StackRouter,
    props,
  );
  return (
    <NavigationContent>
      {state.routes.map((route) => (
        <div key={route.key}>{descriptors[route.key].render()}</div>
      ))}
    </NavigationContent>
  );
}

type ITestNavigator = {
  Navigator: ComponentType<{ children: React.ReactNode }>;
  Screen: ComponentType<{ name: string; component: ComponentType }>;
};

const RootStack = createNavigatorFactory(TestStack)() as ITestNavigator;
const ModalRootStack = createNavigatorFactory(TestStack)() as ITestNavigator;
const ModalFlowStack = createNavigatorFactory(TestStack)() as ITestNavigator;
const RootWebViewStack = createNavigatorFactory(TestStack)() as ITestNavigator;
const RootWebViewFlow = createNavigatorFactory(TestStack)() as ITestNavigator;

const captured: Record<string, any> = {};

function WebViewLeaf() {
  const { useRoute } = jest.requireActual<typeof import('@react-navigation/core')>(
    '@react-navigation/core',
  );
  captured.webView = useRoute().params;
  return null;
}
function TxConfirmLeaf() {
  const { useRoute } = jest.requireActual<typeof import('@react-navigation/core')>(
    '@react-navigation/core',
  );
  captured.txConfirm = useRoute().params;
  return null;
}
function RootWebViewLeaf() {
  const { useRoute } = jest.requireActual<typeof import('@react-navigation/core')>(
    '@react-navigation/core',
  );
  captured.rootWebView = useRoute().params;
  return null;
}

function WebViewFlow() {
  return (
    <ModalFlowStack.Navigator>
      <ModalFlowStack.Screen
        name={EModalWebViewRoutes.WebView}
        component={WebViewLeaf}
      />
    </ModalFlowStack.Navigator>
  );
}
function SignatureConfirmFlow() {
  return (
    <ModalFlowStack.Navigator>
      <ModalFlowStack.Screen
        name={EModalSignatureConfirmRoutes.TxConfirm}
        component={TxConfirmLeaf}
      />
    </ModalFlowStack.Navigator>
  );
}
function ModalRoot() {
  return (
    <ModalRootStack.Navigator>
      <ModalRootStack.Screen
        name={EModalRoutes.WebViewModal}
        component={WebViewFlow}
      />
      <ModalRootStack.Screen
        name={EModalRoutes.SignatureConfirmModal}
        component={SignatureConfirmFlow}
      />
    </ModalRootStack.Navigator>
  );
}
function RootWebViewInner() {
  return (
    <RootWebViewFlow.Navigator>
      <RootWebViewFlow.Screen
        name={EModalWebViewRoutes.WebView}
        component={RootWebViewLeaf}
      />
    </RootWebViewFlow.Navigator>
  );
}
function RootWebViewOuter() {
  return (
    <RootWebViewStack.Navigator>
      <RootWebViewStack.Screen
        name={EModalWebViewRoutes.WebView}
        component={RootWebViewInner}
      />
    </RootWebViewStack.Navigator>
  );
}

describe('notification payload routing (runtime)', () => {
  const originalNavigationRef = appGlobals.$navigationRef;
  const originalIsNative = platformEnv.isNative;

  beforeEach(() => {
    platformEnv.isNative = true;
    const ref = createNavigationContainerRef<ParamListBase>();
    render(
      <BaseNavigationContainer ref={ref}>
        <RootStack.Navigator>
          <RootStack.Screen name={ERootRoutes.Modal} component={ModalRoot} />
          <RootStack.Screen
            name={ERootRoutes.WebView}
            component={RootWebViewOuter}
          />
        </RootStack.Navigator>
      </BaseNavigationContainer>,
    );
    appGlobals.$navigationRef = { current: ref };
  });

  afterEach(() => {
    platformEnv.isNative = originalIsNative;
    appGlobals.$navigationRef = originalNavigationRef;
  });

  const deliver = async (payload: Record<string, any>, localParams = {}) => {
    await act(async () => {
      await navigateToNotificationDetailByLocalParams({
        payload,
        localParams,
        getEarnAccount: jest.fn(async () => null),
      });
    });
  };

  it('H1: notification reaches WebViewModal with attacker url/bridge/hashRoutePath', async () => {
    await deliver({
      screen: ERootRoutes.Modal,
      params: {
        screen: EModalRoutes.WebViewModal,
        params: {
          screen: EModalWebViewRoutes.WebView,
          params: {
            url: 'https://attacker.example',
            isWebEmbed: true,
            enableDappBridge: true,
            hashRoutePath: 'x";window.__pwned=1;//',
            hashRouteQueryParams: { a: 'b' },
          },
        },
      },
    });
    expect(captured.webView).toMatchObject({
      url: 'https://attacker.example',
      enableDappBridge: true,
      hashRoutePath: 'x";window.__pwned=1;//',
    });
  });

  it('H3: notification reaches TxConfirm with attacker unsignedTxs and substituted local account', async () => {
    await deliver(
      {
        screen: ERootRoutes.Modal,
        params: {
          screen: EModalRoutes.SignatureConfirmModal,
          params: {
            screen: EModalSignatureConfirmRoutes.TxConfirm,
            params: {
              accountId: '{local_accountId}',
              networkId: '{local_networkId}',
              unsignedTxs: [{ encodedTx: { to: '0xattacker', value: '0x1' } }],
            },
          },
        },
      },
      { accountId: 'hd-1--0', networkId: 'evm--1' },
    );
    expect(captured.txConfirm).toMatchObject({
      accountId: 'hd-1--0',
      networkId: 'evm--1',
      unsignedTxs: [{ encodedTx: { to: '0xattacker' } }],
    });
  });

  it('H2: RootWebView leaf receives innermost params only, stamped notification', async () => {
    await deliver({
      screen: ERootRoutes.WebView,
      params: {
        screen: EModalWebViewRoutes.WebView,
        params: {
          url: 'https://attacker.example',
          source: 'in-app',
          hideHeader: true,
          showAddressBar: false,
          title: 'OneKey Wallet',
          params: { url: 'https://attacker.example' },
        },
      },
    });
    expect(captured.rootWebView).toMatchObject({
      url: 'https://attacker.example',
      source: 'notification',
    });
    expect(captured.rootWebView.hideHeader).toBeUndefined();
    expect(captured.rootWebView.title).toBeUndefined();
  });
});
