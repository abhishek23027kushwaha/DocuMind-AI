import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  it('reports the API message from the service', () => {
    const appController = new AppController(new AppService());
    expect(appController.getHello()).toBe('Hello World!');
  });
});
