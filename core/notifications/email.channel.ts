/**
 * email.channel.ts
 *
 * Email delivery channel — stub for future implementation.
 * Wire up an email provider (SendGrid, SES, Resend) here.
 */

import { Injectable, Logger } from '@nestjs/common';
import { INotificationChannel, IChannelDeliveryResult }
  from '../../../domain/interfaces/notification-channel.interface';
import { INotification }      from '../../../domain/entities/notification.entity';
import { NotificationChannel } from '../../../domain/enums/notification-channel.enum';

@Injectable()
export class EmailChannel implements INotificationChannel {
  readonly channelName = NotificationChannel.EMAIL;
  private readonly logger = new Logger(EmailChannel.name);

  async send(notification: INotification): Promise<IChannelDeliveryResult> {
    this.logger.warn(`Email channel not implemented. Skipping for notification ${notification.id}`);
    return { success: false, channel: this.channelName, recipients: 0,
      error: 'Email channel not yet implemented' };
  }
}
