/**
 * email.channel.ts
 *
 * Email delivery channel — ready for implementation.
 *
 * To wire up a real provider (SendGrid, AWS SES, Resend):
 *
 *   1. Install the SDK:
 *        npm install @sendgrid/mail
 *        npm install @aws-sdk/client-ses
 *        npm install resend
 *
 *   2. Inject your email service here (or create a separate IEmailProvider
 *      interface mirroring IPushProvider for swappability).
 *
 *   3. Implement send() — load the recipient's email address from a user
 *      profile service or from notification.data['recipientEmail'].
 *
 *   4. Enable EMAIL in DEFAULT_PREFERENCES (currently disabled by default).
 *
 * Example:
 *   async send(notification: INotification): Promise<IChannelDeliveryResult> {
 *     const email = await this.userService.getEmail(notification.userId);
 *     await this.sg.send({ to: email, subject: notification.title, text: notification.body });
 *     return { success: true, channel: this.channelName, recipients: 1 };
 *   }
 */

import { Injectable, Logger } from '@nestjs/common';
import { INotificationChannel, IChannelDeliveryResult }
  from '../../../domain/interfaces/notification-channel.interface';
import { INotification }       from '../../../domain/entities/notification.entity';
import { NotificationChannel } from '../../../domain/enums/notification-channel.enum';

@Injectable()
export class EmailChannel implements INotificationChannel {
  readonly channelName = NotificationChannel.EMAIL;
  private readonly logger = new Logger(EmailChannel.name);

  async send(notification: INotification): Promise<IChannelDeliveryResult> {
    this.logger.warn(
      `Email channel not yet implemented — skipping notification ${notification.id}`,
    );
    return {
      success:    false,
      channel:    this.channelName,
      recipients: 0,
      error:      'Email channel not yet implemented',
    };
  }
}
